/**
 * Compatibility re-export: the peserta hooks live in
 * `web/src/features/participants/queries.ts` now that they call the typed API.
 * Screens can keep importing from `./queries`.
 */
export {
  pesertaQueryKeys,
  usePesertaFormQuery,
  usePesertaGroupFormQuery,
  usePesertaOfficialQuery,
  usePesertaSeniQuery,
  usePesertaTandingQuery,
  useTournamentRedirect,
} from '../../features/participants/queries'
