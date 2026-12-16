import { describe, expect, it } from "vitest";
import { cleanTranscript } from "./meetings";

describe("cleanTranscript", () => {
  it("reads a WebVTT export with voices and joins a speaker's lines", () => {
    const vtt = `WEBVTT\n\nNOTE exported\nby Teams\n\n1\n00:00:01.000 --> 00:00:04.000\n<v Dominic Kavugwi>Good morning everyone.</v>\n\n2\n00:00:04.000 --> 00:00:06.000\n<v Dominic Kavugwi>Let's start.</v>\n\n3\n00:00:06.000 --> 00:00:09.000\n<v Wanjiru>We will send the agreement by Friday.</v>\n`;
    expect(cleanTranscript(vtt, "call.vtt")).toBe("Dominic Kavugwi: Good morning everyone. Let's start.\nWanjiru: We will send the agreement by Friday.");
  });

  it("reads SubRip captions", () => {
    const srt = "1\r\n00:00:01,000 --> 00:00:03,000\r\nPeter: Hello\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,000\r\nPeter: <i>and welcome</i>\r\n";
    expect(cleanTranscript(srt, "x.srt")).toBe("Peter: Hello and welcome");
  });

  it("leaves plain text alone", () => {
    expect(cleanTranscript("  Notes from the call\nNext steps  ", "notes.txt")).toBe("Notes from the call\nNext steps");
  });
});
