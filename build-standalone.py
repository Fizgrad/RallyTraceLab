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

# The AI worker turns these into local Blob URLs only when AI detection starts.
ai_names = ("video-ai-worker.js", "ort.wasm.min.js", "ort-wasm-simd-threaded.mjs",
            "ort-wasm-simd-threaded.wasm", "ballnet.onnx", "ballnet-original.onnx", "tablenet.onnx")
ai_files = {name: base64.b64encode((STATIC / "assets" / name).read_bytes()).decode("ascii")
            for name in ai_names}
ai_tag = '<script type="application/json" id="video-ai-files">'
html = html.replace(ai_tag + "{}</script>", ai_tag + json.dumps(ai_files, separators=(",", ":")) + "</script>")
ai_notices = ("ballnet-NOTICE.txt", "tablenet-NOTICE.txt", "ort-LICENSE.txt", "ort-ThirdPartyNotices.txt")
licences = {name: (STATIC / "assets" / name).read_text(encoding="utf-8") for name in ai_notices}
html = html.replace("</body>", '<script type="application/json" id="video-ai-licences">' +
                    json.dumps(licences, ensure_ascii=False).replace("<", "\\u003c") + "</script>\n</body>")

# Inline classic scripts at the end of the document to preserve defer ordering.
scripts = re.findall(r'  <script defer src="(assets/[\w.-]+)"></script>\n', html)
html = re.sub(r'  <script defer src="assets/[\w.-]+"></script>\n', "", html)
# Online builds load the demuxer on the first video import. Embed it in the offline file.
scripts.insert(scripts.index("assets/video-reader.js"), "assets/video-media.js")
payload = []
for script in scripts:
    source = (STATIC / script).read_text(encoding="utf-8").replace("</script", "<\\/script")
    payload.append('<script data-source="' + script + '">\n' + source + "\n</script>")
html = html.replace("</body>", "\n".join(payload) + "\n</body>")
# Keep existing offline shortcuts working alongside the new download name.
for filename in ("RallyTrace-Lab.html", "RubberBox.html"):
    (ROOT.parent / filename).write_text(html, encoding="utf-8")
