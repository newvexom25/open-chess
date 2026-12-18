import { execFileSync } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const modelName = 'kitten-nano-en-v0_1-fp16'
const releaseUrl = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kitten-nano-en-v0_1-fp16.tar.bz2'
const destination = join('android', 'app', 'src', 'main', 'assets', modelName)
const required = ['model.fp16.onnx', 'tokens.txt', 'voices.bin']

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

if ((await Promise.all(required.map((name) => exists(join(destination, name))))).every(Boolean)) {
  console.log('Kitten Nano model assets already prepared.')
} else {
  const temp = await mkdtemp(join(tmpdir(), 'openchess-kitten-'))
  const archive = join(temp, modelName + '.tar.bz2')
  try {
    console.log('Downloading the 24 MB Kitten Nano English voice model...')
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', releaseUrl, '--output', archive], { stdio: 'inherit' })
    execFileSync('tar', ['-xjf', archive, '-C', temp], { stdio: 'inherit' })
    const extracted = join(temp, modelName)
    await mkdir(destination, { recursive: true })
    for (const name of required) {
      const source = join(extracted, name)
      if (!(await exists(source))) throw new Error('Kitten model archive is missing ' + name)
      await copyFile(source, join(destination, name))
    }
    console.log('Kitten Nano model ready for the Android APK.')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
