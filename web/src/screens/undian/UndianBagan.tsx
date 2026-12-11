/**
 * `/undian/bagan` — bracket gallery, ported from
 * `resources/views/undian/bagan.edge`.
 *
 * The Edge page printed `TEMPLATE_BAGAN` into a hidden input that the legacy JS
 * never used: `initContohBagan` fetched `/template-bagan.json` instead. The
 * gallery therefore tries that static file first (sizes 2..50) and falls back
 * to the `TEMPLATE_BAGAN` setting returned by the screen loader (sizes 2..19 in
 * the seed). One bracket per size, a missing size skipped like the legacy
 * `if (bracketData)`, with the `Bracket <n> : ` labels and `teamWidth: 200`.
 */
import { useMemo } from 'react'
import { BracketGallery } from '../../components/bracket/Bracket'
import { parseBracketTemplate } from '../../components/bracket/bracketData'
import { UndianScreenState } from './UndianScreenState'
import { useBracketGalleryTemplateQuery, useUndianBaganQuery } from './queries'

export function UndianBagan() {
  const screen = useUndianBaganQuery()
  const staticTemplate = useBracketGalleryTemplateQuery()
  const page = screen.data?.data

  const templateState = useMemo(() => {
    if (!page) return { kind: 'none' as const }
    // Legacy gallery source first: `/template-bagan.json` covers sizes 2..50.
    if (staticTemplate.data) {
      return { kind: 'ready' as const, template: staticTemplate.data }
    }
    if (page.templateBagan !== null) {
      try {
        return { kind: 'ready' as const, template: parseBracketTemplate(page.templateBagan) }
      } catch (error) {
        return {
          kind: 'error' as const,
          message: error instanceof Error ? error.message : 'Template bagan tidak valid.',
        }
      }
    }
    if (staticTemplate.isPending) return { kind: 'loading' as const }
    return { kind: 'error' as const, message: 'Template bagan tidak tersedia.' }
  }, [page, staticTemplate.data, staticTemplate.isPending])

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Contoh Bagan</h3>
        </div>
        <div className="col-auto ml-auto text-right mt-n1">
          <nav aria-label="breadcrumb">
            <ol className="breadcrumb bg-transparent p-0 mt-1 mb-0">
              <li className="breadcrumb-item">
                <a href="#">DigiSilat</a>
              </li>
              <li className="breadcrumb-item active" aria-current="page">
                Contoh Bagan
              </li>
            </ol>
          </nav>
        </div>
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="card-title">Bagan</h5>
            </div>
            <div className="card-body js-contoh-bagan">
              <UndianScreenState
                isPending={screen.isPending}
                isError={screen.isError}
                errorMessage={screen.error instanceof Error ? screen.error.message : undefined}
                isFetching={screen.isFetching}
                onRetry={() => void screen.refetch()}
              />
              {templateState.kind === 'ready' ? (
                <BracketGallery template={templateState.template} teamWidth={200} />
              ) : null}
              {!screen.isError && templateState.kind === 'loading' ? (
                <p className="mb-0">Memuat bagan…</p>
              ) : null}
              {!screen.isError && templateState.kind === 'error' ? (
                <div className="alert alert-danger mb-0" role="alert">
                  {templateState.message}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
