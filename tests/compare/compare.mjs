// Compares bloodtag with music-metadata, field by field.
//
//   node compare.mjs BLOODTAG FILE_OR_DIRECTORY...   print what differs
//   node compare.mjs --expect FILE...                print what tests/data/expected.jsonl should be
import { execFileSync } from "node:child_process"
import { readdirSync, statSync } from "node:fs"
import { basename, extname, join } from "node:path"
import { parseFile } from "music-metadata"

// Newer versions of strtok3 return arrays that music-metadata 8.1.4 cannot read, so package.json pins them. Binary data
// becomes base64 here, like in bloodtag's output.
Buffer.prototype.toJSON = Uint8Array.prototype.toJSON = function () {
	return Buffer.from(this).toString("base64")
}
BigInt.prototype.toJSON = function () {
	return Number(this)
}

const EXTENSIONS = ".mp1 .mp2 .mp3 .m2a .aac .flac .mp4 .m4a .m4b .m4r .3gp .ogg .oga .ogv .opus .spx .wav .bwf .aif .aiff .aifc .ape .wv .mpc .dsf .dff .mka .mkv .webm .weba .wma .wmv .asf".split(" ")
const TOLERANCE = 1e-14

async function expected(path) {
	try {
		const metadata = JSON.parse(JSON.stringify(await parseFile(path, { duration: true, includeChapters: true })))
		// It lists some tags that are not in the file, without a value.
		for (const kind in metadata.native) metadata.native[kind] = metadata.native[kind].filter((tag) => tag.value !== undefined)
		return metadata
	} catch (error) {
		return { error: error.message }
	}
}

function* find(path) {
	if (!statSync(path).isDirectory()) yield path
	else for (const name of readdirSync(path).sort()) {
		const child = join(path, name)
		if (statSync(child).isDirectory() || EXTENSIONS.includes(extname(name).toLowerCase())) yield* find(child)
	}
}

function short(value) {
	const text = JSON.stringify(value) ?? "nothing"
	return text.length > 100 ? `${text.slice(0, 100)}… (${text.length})` : text
}

function* differences(want, got, path) {
	if ((want ?? null) === (got ?? null)) return
	if (typeof want === "number" && typeof got === "number" && Math.abs(want - got) <= TOLERANCE * Math.abs(want)) return
	// Text in UTF-16 can have halves of characters, which bloodtag replaces.
	if (typeof want === "string" && want.toWellFormed() === got) return
	if (want && got && typeof want === "object" && typeof got === "object") {
		for (const key of new Set([...Object.keys(want), ...Object.keys(got)])) yield* differences(want[key], got[key], `${path}.${key}`)
	} else yield `${path}: music-metadata ${short(want)}, bloodtag ${short(got)}`
}

const [program, ...paths] = process.argv.slice(2)
if (program === "--expect") {
	for (const path of paths) {
		const { format, common, native } = await expected(path)
		console.log(JSON.stringify({ file: basename(path), format, common, native }))
	}
} else {
	let same = 0
	let more = 0
	let total = 0
	for (const path of paths.flatMap((path) => [...find(path)])) {
		const want = await expected(path)
		let output
		try {
			output = execFileSync(program, ["--duration", "--chapters", "--native", "--", path], { maxBuffer: 2 ** 30, stdio: ["ignore", "pipe", "ignore"] })
		} catch (error) {
			output = error.stdout
		}
		const got = JSON.parse(output)
		const found = want.error && got.error ? []
			: want.error || got.error ? [`music-metadata ${short(want.error ?? "reads it")}, bloodtag ${short(got.error ?? "reads it")}`]
			: ["format", "common", "native"].flatMap((key) => [...differences(want[key], got[key], key)])
		total++
		if (found.length === 0) same++
		// What music-metadata leaves out is no contradiction.
		else if (found.every((line) => line.startsWith("format.") && line.includes(": music-metadata nothing, "))) more++
		else console.log(`${path}\n${found.map((line) => `    ${line}\n`).join("")}`)
	}
	console.log(`${same} of ${total} files are the same, ${more} are and have more in format, ${total - same - more} differ`)
}
