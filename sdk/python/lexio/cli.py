from __future__ import annotations
import json
import os
import sys
from pathlib import Path
from typing import Any

import click

from .client import DEFAULT_BASE_URL, LexioClient
from .errors import LexioConflictError, LexioError
from .models import PromotionResult, RunTestsConfig, PromptEntry

# Exit codes: 0 ok / no-op, 1 failure, 2 usage error, 3 conflict (stale --expect, nothing to roll back to).
EXIT_CONFLICT = 3

CREDS_DIR = Path.home() / ".lexio"
CREDS_FILE = CREDS_DIR / "credentials"


def _load_api_key() -> str | None:
    if os.environ.get("LEXIO_API_KEY"):
        return os.environ["LEXIO_API_KEY"]
    if CREDS_FILE.exists():
        try:
            return json.loads(CREDS_FILE.read_text())["api_key"]
        except Exception:
            pass
    return None


def _save_api_key(key: str) -> None:
    CREDS_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    CREDS_FILE.write_text(json.dumps({"api_key": key}))
    CREDS_FILE.chmod(0o600)


def _client() -> LexioClient:
    key = _load_api_key()
    if not key:
        click.echo("No API key found. Run: lexio login", err=True)
        sys.exit(2)
    # LEXIO_BASE_URL: self-hosted or test deployments; defaults to https://api.lexio.studio.
    return LexioClient(api_key=key, base_url=os.environ.get("LEXIO_BASE_URL") or DEFAULT_BASE_URL)


def _print_table(rows: list[list[str]]) -> None:
    if not rows:
        return
    widths = [max(len(str(r[i])) for r in rows) for i in range(len(rows[0]))]
    sep = "  ".join("-" * w for w in widths)
    for i, row in enumerate(rows):
        click.echo("  ".join(str(cell).ljust(widths[j]) for j, cell in enumerate(row)))
        if i == 0:
            click.echo(sep)


@click.group()
def cli() -> None:
    """Lexio CLI — prompt management and multi-model test runner."""


@cli.command()
def login() -> None:
    """Save API key to ~/.lexio/credentials."""
    key = click.prompt("Paste your Lexio API key", hide_input=True).strip()
    if not key.startswith("lx_"):
        click.echo("Invalid key format. API keys begin with lx_", err=True)
        sys.exit(2)
    _save_api_key(key)
    click.echo(f"Credentials saved to {CREDS_FILE}")


@cli.command()
def status() -> None:
    """Show plan, quota, and BYOK status."""
    e = _client().check_entitlement()
    click.echo(f"Plan:         {e.plan}")
    click.echo(f"Org:          {e.org_id}")
    click.echo(f"Team:         {e.team_id or 'n/a'}")
    click.echo(f"BYOK:         {'enabled' if e.byok_enabled else 'disabled'}")
    click.echo(f"Remaining:    {e.remaining_tokens:,} tokens")
    click.echo(f"Resets:       {e.reset_at}")


@cli.command("get-prompt")
@click.argument("slug")
@click.option("--tag", default=None, help="Fetch by named tag")
@click.option("--version", "ver", type=int, default=None, help="Fetch by version number")
@click.option("--var", "variables", multiple=True, metavar="KEY=VALUE", help="Variable substitution")
@click.option("--json", "json_output", is_flag=True)
def get_prompt(slug: str, tag: str | None, ver: int | None, variables: tuple[str, ...], json_output: bool) -> None:
    """Fetch and print a prompt."""
    vars_dict = {}
    for v in variables:
        k, _, val = v.partition("=")
        vars_dict[k] = val

    result = _client().get_prompt(slug, tag=tag, version=ver, variables=vars_dict or None)
    if json_output:
        click.echo(json.dumps(result.__dict__, indent=2))
        return
    click.echo(f"slug:    {result.slug}")
    click.echo(f"version: {result.version}" + (f"  tag: {result.tag}" if result.tag else ""))
    click.echo("")
    click.echo(result.text)


@cli.command("list-prompts")
@click.option("--tag", "tags", multiple=True, help="Filter by tag")
@click.option("--json", "json_output", is_flag=True)
def list_prompts(tags: tuple[str, ...], json_output: bool) -> None:
    """List available prompts."""
    result = _client().list_prompts(tags=list(tags) or None)
    if json_output:
        click.echo(json.dumps([p.__dict__ for p in result.data], indent=2))
        return
    rows = [["SLUG", "LATEST VERSION", "TAGS", "UPDATED"]]
    for p in result.data:
        rows.append([p.slug, str(p.latest_version), ",".join(p.tags) or "-", p.updated_at[:10]])
    _print_table(rows)
    click.echo(f"\n{result.total} prompt(s)")


@cli.command("run-tests")
@click.option("--config", "config_file", default=None, help="Path to JSON config file")
@click.option("--prompt", "prompt_slugs", multiple=True, help="Prompt slug (repeatable)")
@click.option("--tag", default=None, help="Tag for all --prompt entries")
@click.option("--model", "model_ids", multiple=True, help="Model ID (repeatable)")
@click.option("--evaluator", is_flag=True)
@click.option("--reference", default=None)
@click.option("--async", "async_mode", is_flag=True)
@click.option("--wait", is_flag=True)
@click.option("--output", default=None, help="Write results JSON to file")
@click.option("--format", "fmt", type=click.Choice(["table", "json"]), default="table")
@click.option("--max-cost", type=float, default=None)
def run_tests(
    config_file: str | None,
    prompt_slugs: tuple[str, ...],
    tag: str | None,
    model_ids: tuple[str, ...],
    evaluator: bool,
    reference: str | None,
    async_mode: bool,
    wait: bool,
    output: str | None,
    fmt: str,
    max_cost: float | None,
) -> None:
    """Run prompts against models."""
    if config_file:
        cfg = json.loads(Path(config_file).read_text())
        prompts = [PromptEntry(slug=p.get("slug"), tag=p.get("tag"), version=p.get("version"), variables=p.get("variables")) for p in cfg["prompts"]]
        models = cfg["models"]
        evaluator = cfg.get("evaluator", evaluator)
        reference = cfg.get("referenceAnswer", reference)
    else:
        if not prompt_slugs:
            click.echo("--prompt or --config required", err=True)
            sys.exit(1)
        if not model_ids:
            click.echo("--model required", err=True)
            sys.exit(1)
        prompts = [PromptEntry(slug=s, tag=tag) for s in prompt_slugs]
        models = list(model_ids)

    config = RunTestsConfig(
        prompts=prompts,
        models=models,
        evaluator=evaluator,
        reference_answer=reference,
        async_mode=async_mode or wait,
        max_estimated_cost_usd=max_cost,
    )

    c = _client()
    result = c.run_tests(config)

    if wait and result.status == "queued":
        click.echo(f"Job queued: {result.run_id}. Waiting for completion...")
        result = c.wait_for_result(result.run_id)

    if output:
        Path(output).write_text(json.dumps(result.__dict__, indent=2, default=str))

    if fmt == "json":
        click.echo(json.dumps(result.__dict__, indent=2, default=str))
        return

    if result.status == "queued":
        click.echo(f"Queued. run_id: {result.run_id}")
        click.echo(f"Use: lexio get-result {result.run_id} --wait")
        return

    rows = [["PROMPT", "TAG", "MODEL", "SCORE", "TOKENS", "COST"]]
    for r in result.results:
        rows.append([
            r.prompt_slug or "-",
            r.prompt_tag or "-",
            r.model_id,
            f"{r.evaluator_score.composite_score:.2f}" if r.evaluator_score else "-",
            str(r.total_tokens),
            f"${r.estimated_cost_usd:.4f}",
        ])
    _print_table(rows)


@cli.command("get-result")
@click.argument("run_id")
@click.option("--wait", is_flag=True)
@click.option("--timeout", "timeout_sec", type=int, default=120)
@click.option("--format", "fmt", type=click.Choice(["table", "json"]), default="table")
def get_result(run_id: str, wait: bool, timeout_sec: int, fmt: str) -> None:
    """Fetch result of an async run."""
    c = _client()
    result = c.get_result(run_id)

    if wait and result.status in ("queued", "running"):
        click.echo(f"Status: {result.status}. Waiting...")
        result = c.wait_for_result(run_id, timeout=float(timeout_sec))

    if fmt == "json":
        click.echo(json.dumps(result.__dict__, indent=2, default=str))
        return

    click.echo(f"Status: {result.status}")
    if not result.results:
        return

    rows = [["MODEL", "SCORE", "TOKENS", "COST", "LATENCY"]]
    for r in result.results:
        rows.append([
            r.model_id,
            f"{r.evaluator_score.composite_score:.2f}" if r.evaluator_score else "-",
            str(r.total_tokens),
            f"${r.estimated_cost_usd:.4f}",
            f"{r.latency_ms}ms",
        ])
    _print_table(rows)


@cli.command("list-comparisons")
@click.option("--prompt", "prompt_slug", default=None)
@click.option("--limit", type=int, default=20)
@click.option("--json", "json_output", is_flag=True)
def list_comparisons(prompt_slug: str | None, limit: int, json_output: bool) -> None:
    """List recent comparisons."""
    result = _client().list_comparisons(prompt_slug=prompt_slug, limit=limit)
    if json_output:
        click.echo(json.dumps(result, indent=2))
        return
    click.echo(json.dumps(result, indent=2))


def _print_promotion(r: PromotionResult) -> None:
    frm = f"v{r.from_version.version_number}" if r.from_version else "none"
    to = f"v{r.to_version.version_number}"
    verb = "roll back" if r.action == "rollback" else "promote"
    if r.dry_run:
        click.echo(
            f"Dry run: {r.slug} {to} is already live; nothing would change"
            if r.already_live
            else f"Dry run: would {verb} {r.slug}: {frm} -> {to}"
        )
    elif r.already_live:
        click.echo(f"{r.slug} {to} is already live; nothing changed")
    else:
        click.echo(f"{'Rolled back' if r.action == 'rollback' else 'Promoted'} {r.slug}: {frm} -> {to}")
    if r.request_id:
        click.echo(f"request: {r.request_id}")


def _run_promotion(call: Any, json_output: bool) -> None:
    try:
        result = call(_client())
    except LexioConflictError as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(EXIT_CONFLICT)
    except LexioError as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)
    if json_output:
        from dataclasses import asdict

        click.echo(json.dumps(asdict(result), indent=2))
    else:
        _print_promotion(result)


@cli.command()
@click.argument("slug")
@click.option("--version", "version", type=click.IntRange(min=1), required=True, help="Version number to make live.")
@click.option("--expect", "expect", type=click.IntRange(min=1), default=None,
              help="Only act if this version is live now (exit 3 otherwise).")
@click.option("--dry-run", is_flag=True, help="Show what would change without changing it.")
@click.option("--idempotency-key", default=None, help="Retries with the same key replay the first result.")
@click.option("--json", "json_output", is_flag=True)
def promote(slug: str, version: int, expect: int | None, dry_run: bool, idempotency_key: str | None, json_output: bool) -> None:
    """Make a version live (the API key needs the promote scope)."""
    _run_promotion(
        lambda c: c.promote(slug, version=version, expect_current_version=expect, dry_run=dry_run,
                            idempotency_key=idempotency_key),
        json_output,
    )


@cli.command()
@click.argument("slug")
@click.option("--to", "to_version", type=click.IntRange(min=1), default=None,
              help="Version to go back to (default: the version live before the last promotion).")
@click.option("--expect", "expect", type=click.IntRange(min=1), default=None,
              help="Only act if this version is live now (exit 3 otherwise).")
@click.option("--dry-run", is_flag=True, help="Show what would change without changing it.")
@click.option("--idempotency-key", default=None, help="Retries with the same key replay the first result.")
@click.option("--json", "json_output", is_flag=True)
def rollback(slug: str, to_version: int | None, expect: int | None, dry_run: bool, idempotency_key: str | None, json_output: bool) -> None:
    """Go back to the previous live version."""
    _run_promotion(
        lambda c: c.rollback(slug, to_version=to_version, expect_current_version=expect, dry_run=dry_run,
                             idempotency_key=idempotency_key),
        json_output,
    )


def main() -> None:
    cli()
