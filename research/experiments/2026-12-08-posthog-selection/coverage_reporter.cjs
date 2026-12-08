const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

class SuiteCoverage {
    onTestResult(_test, result) {
        const root = process.env.TSEL_COVERAGE_REPO
        const destination = process.env.TSEL_COVERAGE_OUT
        const suite = path.relative(root, result.testFilePath)
        if (suite.startsWith('..') || !Array.isArray(result.v8Coverage)) return
        const modules = []
        for (const entry of result.v8Coverage) {
            const script = entry.result
            if (!script || typeof script.url !== 'string') continue
            const source = path.relative(root, script.url)
            if (source.startsWith('..') || source.includes('node_modules/') || !/\.[cm]?[jt]sx?$/.test(source)) continue
            const names = new Set()
            let declared = 0
            let called = 0
            for (const fn of script.functions || []) {
                if (!fn.ranges?.length) continue
                declared += 1
                if (fn.ranges[0].count > 0) {
                    called += 1
                    if (fn.functionName) names.add(fn.functionName.slice(0, 100))
                }
            }
            if (called) modules.push([source, called, declared, [...names].sort()])
        }
        const key = crypto.createHash('sha256').update(suite).digest('hex')
        const out = path.join(destination, key + '.json.gz')
        const temp = out + '.' + process.pid
        const record = { suite, passed: result.numPassingTests > 0 && result.numFailingTests === 0 && !result.testExecError, modules }
        fs.writeFileSync(temp, zlib.gzipSync(Buffer.from(JSON.stringify(record)), {level: 2}))
        fs.renameSync(temp, out)
    }
}
module.exports = SuiteCoverage
