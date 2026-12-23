// Checks the checker: `node --test`. A program that is wrong on purpose must not pass.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const folder = mkdtempSync(join(tmpdir(), "bloodtag-"))
after(() => rmSync(folder, { recursive: true }))

const song = here("../data/truth_24_bits.wav")
const right = {
	format: { container: "WAVE", codec: "PCM", lossless: true, duration: 0.1, bitrate: 192000, sampleRate: 8000, numberOfChannels: 1 },
	common: { track: { no: null, of: null } },
	quality: { warnings: [] },
}

/** Run the checker with a program that answers `metadata` whatever the file is. */
function check(metadata, ...files) {
	const program = join(folder, "program")
	writeFileSync(program, `#!/bin/sh\ncat <<'END'\n${JSON.stringify(metadata)}\nEND\n`)
	chmodSync(program, 0o755)
	const { status, stdout } = spawnSync(process.execPath, [here("ffmpeg.mjs"), program, ...files], { encoding: "utf8" })
	return { status, summary: stdout.trim().split("\n").pop(), stdout }
}

test("what is right passes", () => {
	assert.deepEqual([check(right, song).summary, check(right, song).status], ["1 passed, 0 failed, 0 inconclusive, 0 skipped", 0])
})

for (const [name, value] of [["sampleRate", 0], ["sampleRate", undefined], ["sampleRate", 4000], ["numberOfChannels", undefined], ["numberOfChannels", 2], ["duration", undefined], ["duration", 0.3], ["codec", "ADPCM"], ["codec", undefined], ["lossless", false], ["lossless", undefined]]) {
	test(`${name} ${value} fails`, () => {
		const { status, summary } = check({ ...right, format: { ...right.format, [name]: value } }, song)
		assert.deepEqual([summary, status], ["0 passed, 1 failed, 0 inconclusive, 0 skipped", 1])
	})
}

test("files without audio do not count, and are not enough", () => {
	assert.deepEqual([check(right, here("../../README.md")).summary, check(right, here("../../README.md")).status], ["0 passed, 0 failed, 0 inconclusive, 1 skipped", 1])
	assert.equal(check(right, song, here("../../README.md")).summary, "1 passed, 0 failed, 0 inconclusive, 1 skipped")
})

test("a file that is cut off proves nothing", () => {
	const { summary } = check({ ...right, quality: { warnings: [{ message: "incomplete: 50% of the audio is there" }] } }, song)
	assert.equal(summary, "0 passed, 0 failed, 1 inconclusive, 0 skipped")
})
