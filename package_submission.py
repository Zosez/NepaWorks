"""Builds the submission ZIP. Usage: python package_submission.py 07   (your team number)"""
import sys, zipfile
from pathlib import Path
root = Path(__file__).resolve().parent
name = root / f"Herald_Team{sys.argv[1] if len(sys.argv) > 1 else 'XX'}.zip"
skip = {"node_modules", "dist", "__pycache__", "jobs"}
with zipfile.ZipFile(name, "w", zipfile.ZIP_DEFLATED) as z:
    z.write(root / "web/dist/index.html", "DEMO.html")
    z.write(root / "web/dist/index.html", "web/dist/index.html")  # the admin's route planner
    for f in ("README.md", "package.json", ".gitignore"):
        z.write(root / f, f)
    for d in ("docs", "server", "scraper", "data", "web"):
        for f in sorted((root / d).rglob("*")):
            if f.is_file() and f.name not in ("PITCH.md", "VIVA_GUIDE.html") and not f.name.startswith("app.db") and not skip & set(f.relative_to(root).parts):
                z.write(f, f.relative_to(root))
print(name, f"{name.stat().st_size / 1e6:.1f} MB")
