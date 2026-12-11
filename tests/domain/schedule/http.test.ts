/**
 * Handler wiring for the P3 routes: every `Controller.action` the server mounts
 * (POST mutations plus server-only GETs) must be registered when the two handler
 * modules load. React-owned page GETs no longer have handlers.
 */
import { describe, expect, it } from 'bun:test'
import { hasHandler } from '../../../src/http/registry'
import '../../../src/http/handlers/undian'
import '../../../src/http/handlers/jadwal-tanding'

const UNDIAN_HANDLERS = [
  'UndianController.undi',
  'UndianController.exportExcel',
  'UndianController.kunciUndian',
  'FileController.download',
]

const JADWAL_HANDLERS = [
  'JadwalTandingController.generateJadwal',
  'JadwalTandingController.updateGelanggang',
  'JadwalTandingController.updatePartai',
  'JadwalTandingController.resetGelanggang',
  'JadwalTandingController.bracketInfo',
  'JadwalTandingController.rekapJuara',
  'JadwalTandingController.rekapMedali',
  'JadwalTandingController.rekapSeni',
  'JadwalTandingController.getNilai',
  'JadwalTandingController.cetakSemuaJadwal',
  'JadwalTandingController.cetakJadwal',
]

describe('P3 handler registration', () => {
  for (const name of [...UNDIAN_HANDLERS, ...JADWAL_HANDLERS]) {
    it(`registers ${name}`, () => {
      expect(hasHandler(name)).toBe(true)
    })
  }
})
