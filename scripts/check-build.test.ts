import { afterEach, expect, test } from "bun:test";
import { missingFiles } from "./check-build";

const PAGE = `<html><head><link rel="icon" href="/icon.png" />
<link rel="stylesheet" href="/page.css"><script type="module" src="/page.js"></script></head></html>`;

const FILES: Record<string, string> = {
	"/icon.png": "icon",
	"/page.css":
		'a { background: url("./back.png") } b { src: url(data:font/woff2;base64,AA) }',
	"/back.png": "back",
	"/page.js":
		'import { a } from "/part.js"; import("./later.js"); a("https://example.com/other.js");',
	"/part.js": 'import "./page.js"; export const a = (url) => url;',
	"/later.js": 'import { b } from "/last.js"; b();',
	"/last.js": "export const b = () => 1;",
};

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

function serveWithout(...left: string[]): string {
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch(request) {
			const { pathname } = new URL(request.url);
			if (pathname === "/")
				return new Response(PAGE, { headers: { "content-type": "text/html" } });
			const text = left.includes(pathname) ? undefined : FILES[pathname];
			return text === undefined
				? new Response("Not found", { status: 404 })
				: new Response(text, {
						headers: { "content-type": Bun.file(pathname).type },
					});
		},
	});
	return `http://127.0.0.1:${server.port}/?t=token`;
}

test("a page with all of its files has no problem", async () => {
	expect(await missingFiles(serveWithout())).toEqual([]);
});

test.each(
	Object.keys(FILES),
)("finds that %s is not in the app", async (path) => {
	expect(await missingFiles(serveWithout(path))).toEqual([
		`${path} is not in the app (404)`,
	]);
});
