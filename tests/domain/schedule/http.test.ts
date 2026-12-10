/**
 * Handler wiring for the P3 routes: every `Controller.action` the frozen route
 * manifest dispatches to must be registered when the two handler modules load
 * (no 501 on a shipped route).
 */
import { describe, expect, it } from 'bun:test'
import { hasHandler } from '../../../src/http/registry'
import '../../../src/http/handlers/undian'
import '../../../src/http/handlers/jadwal-tanding'

const UNDIAN_HANDLERS = [
  'UndianController.tanding',
  'UndianController.seni',
  'UndianController.undi',
  'UndianController.bagan',
  'UndianController.exportExcel',
  'UndianController.kunciUndian',
  'FileController.download',
]

const JADWAL_HANDLERS = [
  'JadwalTandingController.generateJadwal',
  'JadwalTandingController.jadwalTanding',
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
