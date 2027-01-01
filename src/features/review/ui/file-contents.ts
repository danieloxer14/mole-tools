import { apiUrl } from "./api-json";

export async function fetchFileContents(
	token: string,
	path: string,
	side: "new" | "old",
): Promise<string> {
	const response = await fetch(
		apiUrl(`/api/file?path=${encodeURIComponent(path)}&side=${side}`, token),
		{ headers: { "X-Mole-Token": token } },
	);
	if (!response.ok) throw new Error(`File request failed (${response.status})`);
	return response.text();
}

export function confirmLargeFile(lineCount: number): boolean {
	return window.confirm(
		`This file has ${lineCount} lines. Show the whole file?`,
	);
}
