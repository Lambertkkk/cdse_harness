import pathlib
t = pathlib.Path("backend/cdse_harness/structure3d.py").read_text(encoding="utf-8")
i = t.find("def export_dft_ready")
print(t[i:i+4200])
