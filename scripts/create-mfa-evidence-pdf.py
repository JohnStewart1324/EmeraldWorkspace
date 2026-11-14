from pathlib import Path

from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader


ROOT = Path(r"A:\Github\PortfolioTracker")
INPUTS = [
    Path(r"C:\Users\johns\AppData\Local\Temp\codex-clipboard-6f9d2c1f-230d-4e94-98c0-d1644841f739.png"),
    Path(r"C:\Users\johns\AppData\Local\Temp\codex-clipboard-71c90225-eb07-433b-9bae-a77e8d507774.png"),
]
OUTPUT = ROOT / "output" / "pdf" / "mfa-implementation-screenshots.pdf"


def main() -> None:
    for source in INPUTS:
        if not source.is_file():
            raise FileNotFoundError(source)

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    pdf = None
    for source in INPUTS:
        width, height = ImageReader(str(source)).getSize()
        if pdf is None:
            pdf = canvas.Canvas(str(OUTPUT), pagesize=(width, height))
        else:
            pdf.setPageSize((width, height))
        pdf.drawImage(str(source), 0, 0, width=width, height=height, preserveAspectRatio=True, mask="auto")
        pdf.showPage()
    pdf.save()
    print(OUTPUT)


if __name__ == "__main__":
    main()
