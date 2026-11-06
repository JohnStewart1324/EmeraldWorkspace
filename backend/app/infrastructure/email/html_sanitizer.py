"""Small allow-list sanitizer for report HTML supplied by the browser."""

from __future__ import annotations

from html import escape
from html.parser import HTMLParser
from urllib.parse import urlparse


_ALLOWED_TAGS = {
    "a", "br", "div", "em", "h1", "h2", "h3", "hr", "li", "ol", "p", "small",
    "span", "strong", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
}
_VOID_TAGS = {"br", "hr"}
_ALLOWED_ATTRIBUTES = {
    "a": {"href", "title"},
    "*": {"align", "class", "colspan", "height", "rowspan", "style", "title", "valign", "width"},
}
_BLOCKED_TAGS = {"iframe", "object", "script", "style", "svg", "template"}


def _safe_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    return parsed.scheme in {"http", "https", "mailto"} and bool(parsed.netloc or parsed.scheme == "mailto")


class _EmailHTMLSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.output: list[str] = []
        self._drop_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if self._drop_depth:
            if tag in _BLOCKED_TAGS:
                self._drop_depth += 1
            return
        if tag in _BLOCKED_TAGS:
            self._drop_depth = 1
            return
        if tag not in _ALLOWED_TAGS:
            return
        allowed = _ALLOWED_ATTRIBUTES.get(tag, set()) | _ALLOWED_ATTRIBUTES["*"]
        rendered: list[str] = []
        for name, value in attrs:
            name = name.lower()
            if name not in allowed or value is None:
                continue
            if name == "style":
                lowered = value.lower()
                if any(token in lowered for token in ("url(", "expression(", "-moz-binding", "behavior:")):
                    continue
            if name in {"href", "src"} and not _safe_url(value):
                continue
            rendered.append(f' {name}="{escape(value, quote=True)}"')
        self.output.append(f"<{tag}{''.join(rendered)}>")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if self._drop_depth:
            if tag in _BLOCKED_TAGS:
                self._drop_depth -= 1
            return
        if tag in _ALLOWED_TAGS and tag not in _VOID_TAGS:
            self.output.append(f"</{tag}>")

    def handle_data(self, data: str) -> None:
        if not self._drop_depth:
            self.output.append(escape(data))

    def handle_comment(self, _data: str) -> None:
        return


def sanitize_email_html(value: str) -> str:
    parser = _EmailHTMLSanitizer()
    parser.feed(value)
    parser.close()
    return "".join(parser.output)
