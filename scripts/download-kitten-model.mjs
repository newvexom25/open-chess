import { execFileSync } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const modelName = 'kitten-nano-en-v0_1-fp16'
const releaseUrl = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kitten-nano-en-v0_1-fp16.tar.bz2'
const destination = join('android', 'app', 'src', 'main', 'assets', 'models', modelName)
const required = ['model.fp16.onnx', 'tokens.txt', 'voices.bin', 'lexicon-en-us.txt']

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

if ((await Promise.all(required.map((name) => exists(join(destination, name))))).every(Boolean)) {
  console.log('Kitten Nano model and phonemizer assets already prepared.')
} else {
  const temp = await mkdtemp(join(tmpdir(), 'openchess-kitten-'))
  const archive = join(temp, modelName + '.tar.bz2')
  try {
    console.log('Downloading Kitten Nano English FP16 model and required phonemizer data...')
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', releaseUrl, '--output', archive], { stdio: 'inherit' })
    execFileSync('tar', ['-xjf', archive, '-C', temp], { stdio: 'inherit' })
    const extracted = join(temp, modelName)
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/lexicon-en-us.txt', '--output', join(extracted, 'lexicon-en-us.txt')], { stdio: 'inherit' })
    await rm(join(extracted, 'espeak-ng-data'), { recursive: true, force: true })
    for (const name of required) {
      if (!(await exists(join(extracted, name)))) throw new Error('Kitten model archive is missing ' + name)
    }
    await mkdir(join(destination, '..'), { recursive: true })
    await rm(destination, { recursive: true, force: true })
    await cp(extracted, destination, { recursive: true })
    console.log('Kitten Nano model, eight-speaker data, tokens and English lexicon are ready.')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
