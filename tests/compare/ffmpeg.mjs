// Checks bloodtag against what ffmpeg decodes and ffprobe reports, which music-metadata has no part in.
//
//   node ffmpeg.mjs BLOODTAG FILE_OR_DIRECTORY...
//
// Not every difference is a mistake: files that were cut off still say how long they were, ffprobe counts artwork in the
// bitrate of FLAC, and it guesses that of MP3 files without a Xing header. For ADPCM it repeats what the
// header says, which ffmpeg itself writes wrong.
import { execFile } from "node:child_process"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)
const run = async (program, ...options) => (await exec(program, options, { maxBuffer: 2 ** 30 })).stdout

function* find(path) {
	if (!statSync(path).isDirectory()) yield path
	else for (const name of readdirSync(path).sort()) yield* find(join(path, name))
}

const near = (got, want, ratio, least = 0) => Math.abs(got - want) <= Math.max(least, ratio * want)

/** In seconds, by decoding all of it. */
async function decodedDuration(path) {
	const progress = await run("ffmpeg", "-nostats", "-v", "quiet", "-progress", "-", "-i", path, "-map", "0:a:0", "-f", "null", "-").catch(() => "")
	return Number(progress.match(/out_time_us=(\d+)/g)?.pop().split("=")[1] ?? 0) / 1e6
}

async function check(program, path) {
	const probe = JSON.parse(await run("ffprobe", "-v", "error", "-of", "json", "-show_format", "-show_streams", "-show_chapters", path).catch(() => "{}"))
	const audio = probe.streams?.find((stream) => stream.codec_type === "audio")
	if (!audio) return []
	let metadata
	try {
		metadata = JSON.parse(await run(program, "--duration", "--chapters", "--skip-covers", "--", path))
	} catch (error) {
		return [`refused: ${error.stderr?.trim()}`]
	}
	const { format, common } = metadata
	const found = []
	const report = (what, got, want) => found.push(`${what}: bloodtag ${got ?? "nothing"}, ffmpeg ${want}`)

	const decoded = await decodedDuration(path)
	if (decoded > 0 && !near(format.duration ?? 0, decoded, 0.005, 0.06)) report("duration", format.duration, decoded)
	const bitrate = Number(audio.bit_rate ?? probe.format.bit_rate)
	if (bitrate && !near(format.bitrate ?? bitrate, bitrate, 0.05, 1500)) report("bitrate", format.bitrate, bitrate)
	const rate = Number(audio.sample_rate)
	// Opus always decodes to 48 kHz, and ffmpeg counts the samples of DSD in bytes.
	if (format.sampleRate && ![1, 8].includes(format.sampleRate / rate) && audio.codec_name !== "opus") report("sample rate", format.sampleRate, rate)
	if (format.numberOfChannels && format.numberOfChannels !== audio.channels) report("channels", format.numberOfChannels, audio.channels)

	const chapters = format.chapters ?? []
	if (chapters.length !== probe.chapters.length) report("chapters", chapters.length, probe.chapters.length)
	else chapters.forEach(({ title, sampleOffset }, i) => {
		const { start_time: start, tags } = probe.chapters[i]
		if (!near(sampleOffset / format.sampleRate, Number(start), 0, 0.1)) report(`start of chapter ${i + 1}`, sampleOffset / format.sampleRate, start)
		if (title !== (tags?.title ?? "")) report(`title of chapter ${i + 1}`, title, tags?.title)
	})

	const tags = Object.fromEntries(Object.entries({ ...audio.tags, ...probe.format.tags }).map(([key, value]) => [key.toLowerCase(), value]))
	if (tags.track && Number.parseInt(tags.track) !== (common.track.no ?? 0)) report("track", common.track.no, tags.track)
	const year = Number.parseInt(tags.date)
	if (year && year !== common.year) report("year", common.year, tags.date)
	return found
}

const [program, ...paths] = process.argv.slice(2)
const files = paths.flatMap((path) => [...find(path)])
const results = []
let next = 0
await Promise.all(Array.from({ length: 8 }, async () => {
	while (next < files.length) {
		const i = next++
		results[i] = await check(program, files[i])
	}
}))
results.forEach((found, i) => {
	if (found.length > 0) console.log(`${files[i]}\n${found.map((line) => `    ${line}\n`).join("")}`)
})
console.log(`${results.filter((found) => found.length === 0).length} of ${files.length} files agree`)
