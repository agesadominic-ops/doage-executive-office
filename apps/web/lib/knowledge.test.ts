import { describe, expect, it } from "vitest";
import { checkUpload, parseTags, safeFileName } from "./knowledge";

describe("knowledge uploads", () => {
  it("accepts common office files and flags text for search", () => {
    expect(checkUpload("Board pack.PDF", 1000)).toEqual({ ok: true, mime: "application/pdf", isText: false });
    expect(checkUpload("notes.md", 10)).toMatchObject({ ok: true, isText: true });
  });

  it("refuses empty, oversized and unsupported files", () => {
    expect(checkUpload("a.pdf", 0).ok).toBe(false);
    expect(checkUpload("a.pdf", 5 * 1024 * 1024).ok).toBe(false);
    expect(checkUpload("run.exe", 10).ok).toBe(false);
    expect(checkUpload("noextension", 10).ok).toBe(false);
  });

  it("makes file names safe for storage paths", () => {
    expect(safeFileName("../../Q4 report (final).pdf")).toBe("Q4-report-final.pdf");
    expect(safeFileName("Résumé.docx")).toBe("Resume.docx");
    expect(safeFileName(".pdf")).toBe("file.pdf");
    expect(safeFileName("a/b\\c.txt")).not.toMatch(/[/\\]/);
  });

  it("normalises tags", () => {
    expect(parseTags(" Legal, legal ,NDA,, ")).toEqual(["legal", "nda"]);
  });
});
