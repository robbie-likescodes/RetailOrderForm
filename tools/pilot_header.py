"""Embed an optional owner-supplied horizontal JPEG in the private build."""
import base64
from pathlib import Path
from build_pilot_dialog import source


def logo(header, wordmark=None):
    if wordmark:
        jpeg = Path(wordmark).read_bytes()
        if not jpeg.startswith(b'\xff\xd8\xff'):
            raise ValueError('Use a complete horizontal JPEG wordmark')
        image = 'data:image/jpeg;base64,' + base64.b64encode(jpeg).decode('ascii')
        header = header.replace('<span class="pilot-wordmark">Caffé D’arte</span>',
                                f'<img alt="Caffé D’arte" width="140" height="40" src="{image}">')
    return header


def masthead(html, wordmark=None):
    header = logo(source('shared-pilot/Masthead.html'),wordmark)
    # The standalone and offline builds have different page containers. Replace
    # only their header and role picker. The original Sheets dialog is separate.
    start = html.index('<header ')
    end = html.index('</header>', start) + len('</header>')
    nav = html.index('<nav ', end)
    after = html.index('</nav>', nav) + len('</nav>')
    body = html[:start] + header + html[end:nav] + html[after:]
    return body.replace('</head>', '<style>' + source('shared-pilot/Masthead.css') + '</style></head>', 1)
