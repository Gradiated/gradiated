const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const repo = path.resolve(process.argv[2])
const files = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
const dest = process.argv[4]
const script = path.join(repo, '.github/scripts/jest-select.js')
function earlyClassify(input) {
    const config = input.files.some(p => /^(?:frontend\/jest\.|tsconfig(?:\.|$)|package\.json$|pnpm-lock\.yaml$|babel\.config|webpack\.config|\.nvmrc$)/.test(p))
    if (config || input.files.length > 200) {
        return { mode: input.isDraft ? 'skip' : 'full', reason: {category: config ? 'config_change' : 'over_ceiling'} }
    }
    const changedFiles = input.files.filter(p => /^(frontend|products|common|ee\/frontend)\/.+\.(?:tsx?|jsx?|mjs|cjs)$/.test(p))
        .map(p => path.relative(path.join(repo,'frontend'),path.join(repo,p)))
    return { mode: 'selective', changedFiles }
}
const policy = fs.existsSync(script) ? require(script) : {
    classifyChanges: earlyClassify,
    selectTests(input, find) {
        const c = earlyClassify(input)
        if (c.mode === 'selective' && c.changedFiles.length) {
            try { find(c.changedFiles) } catch { return {mode:'full', reason:{category:'selector_crash'}} }
        }
        return c
    }
}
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
