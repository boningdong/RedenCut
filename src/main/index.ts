import { startRedenCut } from './Application'
import { macAudioDropSource } from './audio/import/MacAudioDropSource'
import { isolateUpgradeRun } from './updates/MacUpdates'

isolateUpgradeRun()
startRedenCut(macAudioDropSource())
