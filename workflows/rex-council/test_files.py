import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile
from openpyxl import Workbook
from council_files import Bundle, PER_FILE


class Attachments(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bundle = Bundle()

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_mixed(self):
        a = self.write("带 空格.md", "hello")
        self.write("src/a/b.py", "world")
        self.bundle.parse(f'分析 "{a}" 和 @{self.root}/src')
        self.assertEqual(list(self.bundle.files.values()), ["hello", "world"])
        a.write_text("changed")
        self.assertNotIn("changed", self.bundle.context())

    def test_filters(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        self.write(".gitignore", "local.txt\n")
        for name in [
            "local.txt",
            ".env",
            "dist/generated.js",
            "secrets.json",
            "node_modules/x",
            "id_rsa",
            "private.key",
        ]:
            self.write(name, "hidden")
        self.write("test.txt", 'password="example123456"')
        f = self.write("ok.txt", "read me")
        (self.root / "link").symlink_to(f)
        self.bundle.parse(str(self.root))
        self.assertEqual(list(self.bundle.files.values()), ["read me"])
        for name in [".env", "local.txt", "link", "test.txt", "missing.txt"]:
            with self.assertRaises(ValueError):
                Bundle().parse(str(self.root / name))

    def test_bounds(self):
        for i in range(9):
            self.write(f"{i}.txt", "x" * (PER_FILE + 5))
        self.bundle.parse(str(self.root))
        self.assertTrue(self.bundle.limited)
        self.assertEqual(self.bundle.size, 80000)
        self.assertIn("已截断", self.bundle.context())

    def test_xlsx(self):
        book = Workbook()
        book.active.append(["first", 734])
        book.create_sheet("private").sheet_state = "hidden"
        path = self.root / "numbers.xlsx"
        book.save(path)
        self.bundle.parse(str(path))
        self.assertIn("734", self.bundle.context())
        self.assertNotIn("private", self.bundle.context())

    def test_text_documents(self):
        for ext, part in [
            ("docx", "word/document.xml"),
            ("pptx", "ppt/slides/slide1.xml"),
        ]:
            p = self.root / ("sample." + ext)
            with ZipFile(p, "w") as archive:
                archive.writestr(part, '<p xmlns="urn:sample"><t>testing</t></p>')
            bundle = Bundle()
            bundle.parse(str(p))
            self.assertIn("testing", bundle.context())

    def test_plain(self):
        q = "说明 https://example.com/main.py 的作用"
        self.assertEqual(q, self.bundle.parse(q))
        self.assertFalse(self.bundle.preview)

    def test_binary(self):
        with self.assertRaises(ValueError):
            self.bundle.parse(str(self.write("x.bin", "abc\x00b")))


if __name__ == "__main__":
    unittest.main()
