const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { createRequire } = require('node:module')

class SuiteLines {
    constructor() {
        this.repo = process.env.TSEL_COVERAGE_REPO
        this.dest = process.env.TSEL_COVERAGE_OUT
        const jest = createRequire(require.resolve('jest', { paths: [path.join(this.repo, 'frontend')] }))
        const core = createRequire(jest.resolve('jest-cli'))
        const engine = createRequire(core.resolve('@jest/core'))
        const reporters = createRequire(engine.resolve('@jest/reporters'))
        this.converter = reporters('v8-to-istanbul')
        this.cache = new Map()
        this.maps = new Map()
    }

    async lines(entry) {
        const { result, codeTransformResult: t } = entry
        const url = result.url
        const name = path.relative(this.repo, url)
        if (name.startsWith('..') || name.includes('node_modules/') || !/\.[cm]?[jt]sx?$/.test(name)) return []
        const signature = crypto.createHash('sha1')
        for (const fn of result.functions) {
            for (const b of fn.ranges) signature.update(b.startOffset + ',' + b.endOffset + ',' + Number(b.count > 0) + '/')
            signature.update('|')
        }
        const id = name + ':' + signature.digest('hex')
        if (this.cache.has(id)) return this.cache.get(id)
        let map
        if (t?.sourceMapPath && fs.existsSync(t.sourceMapPath)) {
            if (!this.maps.has(t.sourceMapPath)) this.maps.set(t.sourceMapPath, JSON.parse(fs.readFileSync(t.sourceMapPath, 'utf8')))
            map = this.maps.get(t.sourceMapPath)
        }
        const input = t && map
            ? { originalSource: t.originalCode, source: t.code, sourceMap: { sourcemap: map } }
            : { source: fs.readFileSync(url, 'utf8') }
        const conv = this.converter(url, t?.wrapperLength || 0, input)
        let data
        try {
            await conv.load()
            conv.applyCoverage(result.functions)
            data = conv.toIstanbul()
        } finally {
            conv.destroy()
        }
        const output = []
        for (const [source, file] of Object.entries(data)) {
            const original = path.relative(this.repo, source)
            if (original.startsWith('..') || original.includes('node_modules/') || !/\.[cm]?[jt]sx?$/.test(original)) continue
            const hits = new Set()
            for (const [key, count] of Object.entries(file.s)) {
                if (count > 0) hits.add(file.statementMap[key].start.line)
            }
            const sorted = [...hits].sort((a, b) => a - b)
            const spans = []
            for (const line of sorted) {
                if (spans.length && spans[spans.length-1][1] === line-1) spans[spans.length-1][1] = line
                else spans.push([line, line])
            }
            if (spans.length) output.push([original, spans])
        }
        this.cache.set(id, output)
        return output
    }

    async onTestResult(_test, result) {
        const suite = path.relative(this.repo, result.testFilePath)
        if (suite.startsWith('..') || !Array.isArray(result.v8Coverage)) return
        const modules = []
        let errors = 0
        for (const entry of result.v8Coverage) {
            try { modules.push(...await this.lines(entry)) }
            catch { errors++ }
        }
        const record = { suite, passed: result.numPassingTests > 0 && result.numFailingTests === 0 && !result.testExecError, modules, errors }
        const key = crypto.createHash('sha256').update(suite).digest('hex')
        const out = path.join(this.dest, key + '.json.gz')
        const temp = out + '.' + process.pid
        fs.writeFileSync(temp, zlib.gzipSync(Buffer.from(JSON.stringify(record)), {level: 2}))
        fs.renameSync(temp, out)
    }
}
module.exports = SuiteLines
