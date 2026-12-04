"""Bundle the static app into one offline HTML file. Run from any directory."""
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "dist"
html = (STATIC / "index.html").read_text(encoding="utf-8")
html = re.sub(
    r'<link rel="stylesheet" href="(assets/[\w.-]+\.css)">',
    lambda match: "<style>\n" + (STATIC / match[1]).read_text(encoding="utf-8") + "\n</style>",
    html,
)
mark = base64.b64encode((STATIC / "assets" / "mark.svg").read_bytes()).decode("ascii")
html = html.replace('href="assets/mark.svg"', 'href="data:image/svg+xml;base64,' + mark + '"')

licence = base64.b64encode((STATIC / "assets" / "SpinDOE-LICENSE.txt").read_bytes()).decode("ascii")
html = html.replace('href="assets/SpinDOE-LICENSE.txt"', 'href="data:text/plain;base64,' + licence + '"')

# Embed the same match films and thumbnails for file:// playback and downloads.
videos = {
    file.name: base64.b64encode(file.read_bytes()).decode("ascii")
    for file in sorted((STATIC / "videos").glob("*"))
    if file.suffix in (".mp4", ".jpg")
}
media_tag = '<script type="application/json" id="rally-media">'
html = html.replace(media_tag + "{}</script>", media_tag + json.dumps(videos, separators=(",", ":")) + "</script>")

# Inline classic scripts at the end of the document to preserve defer ordering.
scripts = re.findall(r'  <script defer src="(assets/[\w.-]+)"></script>\n', html)
html = re.sub(r'  <script defer src="assets/[\w.-]+"></script>\n', "", html)
# Online builds load the demuxer on the first video import. Embed it in the offline file.
scripts.insert(scripts.index("assets/video-reader.js"), "assets/video-media.js")
payload = []
for script in scripts:
    source = (STATIC / script).read_text(encoding="utf-8").replace("</script", "<\\/script")
    payload.append("<script>\n" + source + "\n</script>")
html = html.replace("</body>", "\n".join(payload) + "\n</body>")
# Keep existing offline shortcuts working alongside the new download name.
for filename in ("RallyTrace-Lab.html", "RubberBox.html"):
    (ROOT.parent / filename).write_text(html, encoding="utf-8")
