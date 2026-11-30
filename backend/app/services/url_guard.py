"""SSRF guard for customer-supplied webhook URLs.

A webhook makes our servers call a URL the customer chose, so it must never
reach internal addresses (cloud metadata at 169.254.169.254, localhost, private
networks). ``assert_public_https_url`` requires https, no embedded credentials,
and that *every* address the host resolves to is globally routable.

Known residual risk: the check resolves DNS separately from the request, so a
hostile DNS server could answer differently the second time (DNS rebinding).
Redirects are never followed, which removes the more common bypass. Pinning the
resolved address for the connection is the next hardening step (see
docs/known-limitations.md).
"""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlsplit


class UnsafeUrl(ValueError):
    """The URL must not be contacted."""


def assert_public_https_url(url: str) -> None:
    try:
        parts = urlsplit(url)
        host = parts.hostname
        port = parts.port or 443
    except ValueError as exc:
        raise UnsafeUrl("malformed URL") from exc

    if parts.scheme != "https":
        raise UnsafeUrl("webhook URL must use https")
    if parts.username or parts.password:
        raise UnsafeUrl("webhook URL must not contain credentials")
    if not host:
        raise UnsafeUrl("webhook URL has no host")

    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise UnsafeUrl("webhook host does not resolve") from exc
    if not infos:
        raise UnsafeUrl("webhook host does not resolve")

    for info in infos:
        address = ipaddress.ip_address(info[4][0].split("%")[0])
        if address.version == 6 and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        if not address.is_global or address.is_multicast:
            raise UnsafeUrl("webhook host resolves to a non-public address")
