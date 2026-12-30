import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readRuntimeLock } from './RuntimeLock.mjs'
import { validateWindowsInputs, downloadWindowsInputs } from './WindowsBuildInputs.mjs'

export function whisperInputs({ sources, buildTools }) {
  const { cmake, ninja, llvmMingw, vulkanHeaders, vulkanLoader, shaderc } = buildTools
  return validateWindowsInputs('whisper', {
    whisperCpp: sources.whisperCpp,
    cmake,
    ninja,
    llvmMingw,
    vulkanHeaders,
    vulkanLoader,
    spirvHeaders: buildTools.spirvHeaders,
    shaderc,
  })
}

export function whisperFlags(vulkan) {
  const flags = [
    '-G',
    'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    '-DCMAKE_EXE_LINKER_FLAGS=-static',
    // libc++ needs explicit headers for partial_sort and hardware_destructive_interference_size.
    '-DCMAKE_CXX_FLAGS=-include algorithm -include new',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_EXAMPLES=ON',
    '-DGGML_NATIVE=OFF',
    '-DGGML_OPENMP=OFF',
    ...['SSE42', 'AVX', 'AVX2', 'BMI2', 'FMA', 'F16C'].map((feature) => `-DGGML_${feature}=OFF`),
    `-DGGML_VULKAN=${vulkan ? 'ON' : 'OFF'}`,
  ]
  return flags
}

async function limitShaderJobs(source) {
  // Each Ninja job also launches its own pool of up to 16 shader compilers.
  const path = join(source, 'ggml/src/ggml-vulkan/vulkan-shaders/vulkan-shaders-gen.cpp')
  const original = await readFile(path, 'utf8')
  const limited = original.replace(
    'std::min(16u, std::thread::hardware_concurrency())',
    'std::min(2u, std::thread::hardware_concurrency())',
  )
  if (limited === original)
    throw new Error('Review shader concurrency for this whisper.cpp version')
  await writeFile(path, limited)
}

async function compile(root, inputs, archives) {
  const { SystemRoot } = process.env
  const system = join(SystemRoot, 'System32')
  const cmake = join(root, inputs.cmake.archive.slice(0, -4), 'bin')
  const compiler = join(root, inputs.llvmMingw.archive.slice(0, -4), 'bin')
  const env = {
    SystemRoot,
    TEMP: root,
    TMP: root,
    USERPROFILE: root,
    CC: 'clang',
    CXX: 'clang++',
    PATH: [compiler, cmake, root, system].join(';'),
    CMAKE_BUILD_PARALLEL_LEVEL: '2',
  }
  const run = (exe, args) => execFileSync(exe, args, { cwd: root, env, stdio: 'inherit' })
  const files = {
    vulkanLoader: ['clang64/lib/libvulkan-1.dll.a'],
    vulkanHeaders: ['clang64/include'],
    spirvHeaders: ['clang64/include', 'clang64/share'],
    shaderc: ['clang64/bin/glslc.exe'],
  }
  for (const [name, archive] of Object.entries(archives)) {
    run(join(system, 'tar.exe'), ['-xf', archive, ...(files[name] ?? [])])
  }
  const source = join(root, inputs.whisperCpp.sourceDirectory)
  await limitShaderJobs(source)
  const output = join(root, 'output')
  const sdk = join(root, 'clang64').replaceAll('\\', '/')
  const recipes = {}
  for (const backend of ['cpu', 'vulkan']) {
    const flags = whisperFlags(backend === 'vulkan')
    recipes[backend] = flags
    const sdkFlags =
      backend === 'cpu'
        ? []
        : [
            `-DVulkan_INCLUDE_DIR=${sdk}/include`,
            `-DCMAKE_PREFIX_PATH=${sdk}`,
            `-DVulkan_LIBRARY=${sdk}/lib/libvulkan-1.dll.a`,
            `-DVulkan_GLSLC_EXECUTABLE=${sdk}/bin/glslc.exe`,
          ]
    run(join(cmake, 'cmake.exe'), ['-S', source, '-B', backend, ...flags, ...sdkFlags])
    run(join(cmake, 'cmake.exe'), ['--build', backend, '--target', 'whisper-cli'])
    await mkdir(join(output, backend), { recursive: true })
    await copyFile(
      join(root, backend, 'bin', 'whisper-cli.exe'),
      join(output, backend, 'whisper-cli.exe'),
    )
  }
  await copyFile(join(source, 'LICENSE'), join(output, 'LICENSE'))
  await writeFile(join(output, 'inputs.json'), JSON.stringify({ inputs, recipes }, null, 2))
  return output
}

export async function buildWindowsWhisper(projectRoot) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Whisper component requires win32-x64')
  const inputs = whisperInputs(await readRuntimeLock())
  const archives = await downloadWindowsInputs(projectRoot, inputs)
  const build = join(projectRoot, '.runtime', 'build')
  await mkdir(build, { recursive: true })
  const root = await mkdtemp(join(build, 'w-'))
  const destination = join(build, 'win32-x64-whisper')
  try {
    await rename(await compile(root, inputs, archives), destination)
    return destination
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
