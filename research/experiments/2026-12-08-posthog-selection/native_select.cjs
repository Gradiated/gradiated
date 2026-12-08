const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const repo = path.resolve(process.argv[2])
const files = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
const dest = process.argv[4]
const policy = require(path.join(repo, '.github/scripts/jest-select.js'))
const input = { files, diffOutcome: 'success', isDraft: false, forceFull: false, installOutcome: 'success' }
const ready = policy.classifyChanges(input)
const draft = policy.classifyChanges({ ...input, isDraft: true })
let paths = []
let resolverError = null
const final = policy.selectTests(input, changed => {
    try {
        const output = execFileSync('pnpm', ['jest', '--listTests', '--findRelatedTests', ...changed], {
            cwd: path.join(repo, 'frontend'), encoding: 'utf8', timeout: 120000, maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe']
        })
        paths = [...new Set(output.split('\n').filter(line => path.isAbsolute(line)).map(p => path.relative(repo,p)))].sort()
        return paths
    } catch (err) {
        resolverError = err.code || String(err.status || 'failed')
        throw err
    }
})
fs.writeFileSync(dest, JSON.stringify({ ready: ready.mode, draft: draft.mode, mode: final.mode,
    reason: final.reason?.category, classifiedSources: ready.changedFiles?.length, paths, resolverError }))
