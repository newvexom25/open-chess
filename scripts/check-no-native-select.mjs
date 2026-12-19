import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = new URL('../src/', import.meta.url)
const sourceRoot = root.pathname
const files = []

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) walk(fullPath)
    else if (/\.(tsx|jsx)$/.test(entry.name)) files.push(fullPath)
  }
}

walk(sourceRoot)
const violations = []
for (const file of files) {
  const content = readFileSync(file, 'utf8')
  if (/<\s*select\b/.test(content)) violations.push(relative(sourceRoot, file))
}
if (violations.length) {
  console.error('Use the shared Picker component instead of native HTML select menus:')
  for (const file of violations) console.error('  - ' + file)
  process.exit(1)
}
console.log('Picker rule passed: no native HTML select menus found in app source.')
