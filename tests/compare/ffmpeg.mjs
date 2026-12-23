// Checks bloodtag against ffmpeg, which music-metadata has no part in.
//
//   node ffmpeg.mjs BLOODTAG FILE_OR_DIRECTORY...
//
// Each file has one of four results:
//
//   passed        everything that could be checked is right
//   failed        something is wrong or missing
//   inconclusive  ffmpeg cannot tell what is right: it could not decode the file, or the file was cut off
//   skipped       ffmpeg finds no audio in it
//
// The exit code is 0 only if files passed and none failed. Duration and bitrate come from the packets and from decoding them,
// not from headers, which ffprobe believes even when they are wrong.
import { execFile, spawn } from "node:child_process"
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

/** In seconds, by decoding all of it to 8-bit mono at 48 kHz and counting the samples. */
function decode(path) {
	return new Promise((resolve) => {
		const ffmpeg = spawn("ffmpeg", ["-nostdin", "-v", "quiet", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "u8", "-"], { stdio: ["ignore", "pipe", "ignore"] })
		let samples = 0
		ffmpeg.stdout.on("data", (chunk) => { samples += chunk.length })
		ffmpeg.on("error", () => resolve(0))
		ffmpeg.on("close", () => resolve(samples / 48000))
	})
}

/** In bytes, without artwork and what containers add. */
async function packetSize(path) {
	const sizes = await run("ffprobe", "-v", "quiet", "-select_streams", "a:0", "-show_entries", "packet=size", "-of", "csv=p=0", path).catch(() => "")
	return sizes.split("\n").reduce((sum, size) => sum + (Number.parseInt(size) || 0), 0)
}

// How bloodtag names what ffmpeg calls by these names, in the container or the codec, and whether nothing is lost.
const CODECS = [
	[/^mp1/, /Layer 1/i, false], [/^mp2/, /Layer 2/i, false], [/^mp3/, /Layer 3/i, false],
	[/^aac/, /AAC/, false], [/^alac/, /ALAC/, true], [/^flac/, /FLAC/, true], [/^ape/, /Monkey's Audio/, true],
	[/^vorbis/, /Vorbis/i, false], [/^opus/, /Opus/i, false], [/^speex/, /Speex/, false], [/^e?ac3/, /AC-?3/, false],
	[/^wma(v1|v2|pro)/, /Windows Media Audio/, false], [/^wmalossless/, /Windows Media Audio.*Lossless/, true],
	[/^musepack/, /Musepack/, false], [/^dsd/, /DSF|DSDIFF|DSD/, true], [/^wavpack/, /WavPack/i],
	[/^adpcm/, /ADPCM|IMA/, false], [/^pcm_(mu|a)law/, /[µu]-?law|a-?law|non-PCM \([67]\)/i, false],
	[/^pcm_f/, /(?<!AD)PCM|float/i, true], [/^pcm/, /(?<!AD)PCM/, true],
]

/** The year of a date, if there is no doubt about it. */
function yearOf(date) {
	const years = [...(date ?? "").matchAll(/(?<!\d)\d{4}(?!\d)/g)].map(([year]) => Number(year)).filter((year) => year >= 1800 && year < 2100)
	return years.length === 1 ? years[0] : undefined
}

async function check(program, path) {
	const probe = JSON.parse(await run("ffprobe", "-v", "error", "-of", "json", "-show_format", "-show_streams", "-show_chapters", path).catch(() => "{}"))
	const audio = probe.streams?.find((stream) => stream.codec_type === "audio")
	if (!audio) return { result: "skipped", notes: [] }
	let metadata
	try {
		metadata = JSON.parse(await run(program, "--duration", "--chapters", "--skip-covers", "--", path))
	} catch (error) {
		return { result: "failed", notes: [`refused: ${error.stderr?.trim() || error.message}`] }
	}
	const { format, common, quality } = metadata
	const wrong = []
	const unclear = []
	let checks = 0
	/** Nothing, zero and what is not a number are never right if ffmpeg knows better. */
	const compare = (what, got, want, right) => {
		checks++
		if (got === undefined || got === null || got === 0 || Number.isNaN(got) || !right(got)) wrong.push(`${what}: bloodtag ${got ?? "nothing"}, ffmpeg ${want}`)
	}

	const decoded = await decode(path)
	const stated = Number(probe.format.duration)
	const cutOff = quality.warnings.some(({ message }) => message.startsWith("incomplete")) || (decoded > 0 && stated > decoded * 1.05 + 0.2 && near(format.duration ?? 0, stated, 0.01))
	if (!(decoded > 0)) unclear.push("duration: ffmpeg decodes nothing")
	else if (cutOff) unclear.push(`duration: cut off, ${decoded} of ${format.duration} seconds are there`)
	else {
		// Encoders add up to 0.1 seconds of silence, which only some decoders remove.
		compare("duration", format.duration, decoded, (got) => near(got, decoded, 0.005, 0.1))
		// In less, what surrounds the packets weighs too much.
		const bitrate = (await packetSize(path)) * 8 / decoded
		if (decoded >= 1 && bitrate > 0) compare("bitrate", format.bitrate, Math.round(bitrate), (got) => near(got, bitrate, 0.05, 2000))
	}

	const codec = CODECS.find(([name]) => name.test(audio.codec_name))
	if (codec) {
		const [, name, lossless] = codec
		const got = [format.container, format.codec].filter(Boolean).join(", ")
		compare("codec", got, audio.codec_name, () => name.test(got))
		if (lossless !== undefined) compare("lossless", format.lossless, lossless, () => format.lossless === lossless)
	} else unclear.push(`codec: ${audio.codec_name} is not in the list of this program`)

	const rate = Number(audio.sample_rate)
	const isDsd = audio.codec_name.startsWith("dsd") || format.codec === "DSD"
	if (!(rate > 0)) unclear.push("sample rate: unknown to ffmpeg")
	// Opus always decodes to 48 kHz, and says what it was made from. ffmpeg counts the samples of DSD in bytes.
	else if (audio.codec_name === "opus") compare("sample rate", format.sampleRate, rate, (got) => got > 0)
	else compare("sample rate", format.sampleRate, rate, (got) => got === (isDsd ? rate * 8 : rate))
	if (audio.channels > 0) compare("channels", format.numberOfChannels, audio.channels, (got) => got === audio.channels)
	else unclear.push("channels: unknown to ffmpeg")

	const chapters = format.chapters ?? []
	if (probe.chapters.length > 0) compare("chapters", chapters.length, probe.chapters.length, (got) => got === probe.chapters.length)
	if (chapters.length === probe.chapters.length) chapters.forEach(({ title, sampleOffset }, i) => {
		const { start_time: start, tags } = probe.chapters[i]
		const seconds = sampleOffset / format.sampleRate
		checks++
		if (!near(seconds, Number(start), 0, 0.1)) wrong.push(`start of chapter ${i + 1}: bloodtag ${seconds}, ffmpeg ${start}`)
		if (title !== (tags?.title ?? "")) wrong.push(`title of chapter ${i + 1}: bloodtag ${title}, ffmpeg ${tags?.title}`)
	})

	const tags = Object.fromEntries(Object.entries({ ...audio.tags, ...probe.format.tags }).map(([key, value]) => [key.toLowerCase(), value]))
	const track = Number.parseInt(tags.track)
	if (track > 0) compare("track", common.track.no, tags.track, (got) => got === track)
	const year = yearOf(tags.date)
	if (year) compare("year", common.year, tags.date, (got) => got === year)
	else if (tags.date) unclear.push(`year: ${tags.date} can be read in different ways, bloodtag says ${common.year ?? "nothing"}`)

	if (wrong.length > 0) return { result: "failed", notes: [...wrong, ...unclear] }
	return { result: unclear.length > 0 || checks === 0 ? "inconclusive" : "passed", notes: unclear }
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
const count = { passed: 0, failed: 0, inconclusive: 0, skipped: 0 }
results.forEach(({ result, notes }, i) => {
	count[result]++
	if (result === "failed" || result === "inconclusive") console.log(`${result} ${files[i]}\n${notes.map((note) => `    ${note}\n`).join("")}`)
})
console.log(Object.entries(count).map(([result, n]) => `${n} ${result}`).join(", "))
process.exitCode = count.failed === 0 && count.passed > 0 ? 0 : 1
