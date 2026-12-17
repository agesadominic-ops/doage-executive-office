import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildXlsx, colName, sheetNames } from "./xlsx";

/** Reads the files back out of a zip, using the central directory. */
function unzip(buf: Buffer) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const localName = buf.readUInt16LE(offset + 26);
    const data = buf.subarray(offset + 30 + localName, offset + 30 + localName + size);
    files.set(name, inflateRawSync(data).toString("utf8"));
    at += 46 + nameLen;
  }
  return files;
}

describe("xlsx", () => {
  it("names columns like Excel", () => {
    expect([0, 25, 26, 27, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });

  it("makes sheet names valid and unique", () => {
    expect(sheetNames(["Tasks: open/closed", "Tasks: open/closed", "", "A very long sheet name that goes past the limit"]))
      .toEqual(["Tasks  open closed", "Tasks  open closed 2", "Sheet", "A very long sheet name that goe"]);
  });

  it("writes a workbook with escaped text, numbers and dates", () => {
    const files = unzip(buildXlsx([{ name: "Deals", columns: [{ header: "Deal" }, { header: "Value" }, { header: "Close" }],
      rows: [["Acme <& Co>", 1500.5, "2026-12-17"], ["=HYPERLINK(\"x\")", null, null]] }]));
    expect([...files.keys()]).toEqual(expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml"]));
    const sheet = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain("Acme &lt;&amp; Co&gt;");
    expect(sheet).toContain("<v>1500.5</v>");
    expect(sheet).toContain('<c r="C2" s="2"><v>46373</v></c>');
    // Text that looks like a formula stays text.
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK');
    expect(sheet).not.toContain("<f>");
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Deals"');
  });
});
