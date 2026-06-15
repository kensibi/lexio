# Branch Protection

All implementation work must be committed to feature branches and merged into
`main` through pull requests. Do not push implementation commits directly to
`main`.

## Required GitHub Setting

Enable a branch protection rule or repository ruleset for `main` with:

- Require a pull request before merging.
- Require status checks to pass before merging.
- Include the `Reject Direct Main Pushes / Require PR Merge` status check.
- Do not allow bypassing the rule except for explicitly approved repository
  administrators.

The workflow in `.github/workflows/reject-direct-main-push.yml` validates every
push to `main`. It accepts a pushed SHA only when GitHub reports that the SHA is
the merge commit of a merged pull request targeting `main`; otherwise it fails
with a direct-push rejection.

GitHub Actions cannot act as a true pre-receive hook on GitHub.com by itself.
The branch protection or ruleset is what blocks direct pushes before they land;
the workflow provides the required status check and audit trail.
