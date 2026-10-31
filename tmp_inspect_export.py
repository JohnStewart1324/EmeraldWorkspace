from pathlib import Path
import zipfile

root = Path(r"A:\Github\PortfolioTracker")
for path in sorted(root.glob("midas-backend-data-export*.zip")):
    print("===", path.name, path.stat().st_size)
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()[:30]
        print("files", names)
