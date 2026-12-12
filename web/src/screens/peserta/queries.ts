/**
 * Compatibility re-export: the peserta hooks live in
 * `web/src/features/participants/queries.ts`. Screens keep importing from `./queries`.
 */
export {
  pesertaQueryKeys,
  usePesertaFormQuery,
  usePesertaGroupFormQuery,
  usePesertaOfficialQuery,
  usePesertaSeniQuery,
  usePesertaTandingQuery,
} from '../../features/participants/queries'
