import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

writeFileSync(join(process.argv[2], String(process.pid)), '')
setInterval(() => {}, 1000)
