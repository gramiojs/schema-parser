import { expect, test } from "bun:test";
import * as cheerio from "cheerio";
import { parseAnchor } from "../src/parsers/archor.ts";
import { toCustomSchema } from "../src/to-custom-schema.ts";

test("RichText preserves strings, recursive arrays and linked object alternatives", () => {
	const $ = cheerio.load(`
        <h4><a class="anchor" name="richtext" href="#richtext"></a>RichText</h4>
        <p>This object represents a rich formatted text. Currently, it can be either a String for plain text, an Array of <a href="#richtext">RichText</a>, or any of the following types:</p>
        <ul><li><a href="#richtextbold">RichTextBold</a></li><li><a href="#richtexttonaddress">RichTextTonAddress</a></li></ul>
    `);
	const section = parseAnchor($, $('a[name="richtext"]'));
	if (!section) throw new Error("Expected RichText section");
	const schema = toCustomSchema(
		{ major: 10, minor: 5, release_date: { day: 22, month: 11, year: 2026 } },
		[section],
	);
	const richText = schema.objects.find((object) => object.name === "RichText");
	expect(richText?.type).toBe("oneOf");
	if (richText?.type !== "oneOf") throw new Error("Expected a union");
	expect(richText.oneOf).toMatchObject([
		{ type: "string" },
		{
			type: "array",
			arrayOf: { type: "reference", reference: { name: "RichText" } },
		},
		{ type: "reference", reference: { name: "RichTextBold" } },
		{ type: "reference", reference: { name: "RichTextTonAddress" } },
	]);
});
