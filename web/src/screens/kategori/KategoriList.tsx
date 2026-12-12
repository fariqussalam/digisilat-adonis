import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type {
  KategoriList as KategoriScreenData,
  KategoriMasterRow,
  KategoriSeniRow,
  KategoriType,
  KategoriTypeGroup,
} from '@shared/kategori'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { useCategoriesQuery } from '../../features/categories/queries'
import {
  useCreateCategoryMutation,
  useDeleteCategoryMutation,
  useUpdateCategoryMutation,
} from '../../features/categories/mutations'

/**
 * Port of `resources/views/kategori/index.edge`.
 *
 * Three tables, same card/header/column order and labels:
 * - Kontingen and Kelas (from `typeList`) with Ajax add/edit/delete,
 * - Kategori Seni with plain edit/delete links, exactly like the Edge page.
 *
 * DataTables becomes the shared `DataTable`; the vex dialogs become the React
 * `KategoriDialog`. Mutations reuse the legacy endpoints through
 * `postLegacyJson` (`/kategori/save|update|delete`) and then invalidate the
 * screen query, which is the React equivalent of the legacy
 * `window.location.reload()` after each Ajax call.
 */
interface KategoriDialogState {
  mode: 'create' | 'edit'
  /** Master table the dialog belongs to (`data-type` in the legacy markup). */
  type: KategoriTypeGroup['type']
  /** Display name from the payload (`Kontingen` / `Kelas`). */
  name: string
  /** Row id for `POST /kategori/update`; absent for create. */
  id?: number
  initialNama: string
  tournamentId: number
}

export function KategoriList() {
  const query = useCategoriesQuery()
  const navigate = useNavigate()
  const createCategory = useCreateCategoryMutation()
  const updateCategory = useUpdateCategoryMutation()
  const deleteCategory = useDeleteCategoryMutation()

  const [dialog, setDialog] = useState<KategoriDialogState | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const busy = createCategory.isPending || updateCategory.isPending
  const listError = error ?? (deleteCategory.error instanceof Error ? deleteCategory.error.message : null)

  // Legacy `requireTournament`: the Edge handler 302s to `/tournament` when no
  // tournament is active. The JSON loader cannot redirect, so the screen does.
  const activeTournament = query.data?.data.tournament
  useEffect(() => {
    if (query.data && activeTournament === null) {
      void navigate({ to: '/tournament', replace: true })
    }
  }, [navigate, query.data, activeTournament])

  function openCreate(group: KategoriTypeGroup) {
    setDialogError(null)
    if (!activeTournament) return
    setDialog({ mode: 'create', type: group.type, name: group.name, initialNama: '', tournamentId: activeTournament.id })
  }

  function openEdit(group: KategoriTypeGroup, row: KategoriMasterRow) {
    setDialogError(null)
    if (!activeTournament) return
    setDialog({
      tournamentId: activeTournament.id,
      mode: 'edit',
      type: group.type,
      name: group.name,
      id: row.id,
      initialNama: row.nama,
    })
  }

  async function saveKategori(nama: string) {
    if (!dialog) return
    setDialogError(null)
    try {
      if (dialog.mode === 'edit' && dialog.id !== undefined) {
        await updateCategory.mutateAsync({
          type: dialog.type,
          tournamentId: dialog.tournamentId,
          id: dialog.id,
          body: { type: dialog.type, nama },
        })
      } else {
        await createCategory.mutateAsync({ body: { type: dialog.type, nama }, tournamentId: dialog.tournamentId })
      }
      setDialog(null)
    } catch (caught) {
      setDialogError(caught instanceof Error ? caught.message : 'Gagal menyimpan data.')
    }
  }

  async function deleteKategori(type: KategoriType, row: KategoriMasterRow | KategoriSeniRow) {
    // Same copy as the legacy `vex.dialog.confirm`.
    if (!activeTournament || !window.confirm('Yakin ingin menghapus data ?')) return
    setError(null)
    try {
      await deleteCategory.mutateAsync({ type, id: row.id, tournamentId: activeTournament.id })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menghapus data.')
    }
  }

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Kategori</h3>
        </div>
        <div className="col-auto ml-auto text-right mt-n1">
          <nav aria-label="breadcrumb">
            <ol className="breadcrumb bg-transparent p-0 mt-1 mb-0">
              <li className="breadcrumb-item">
                <a href="#">DigiSilat</a>
              </li>
              <li className="breadcrumb-item active" aria-current="page">
                Kategori
              </li>
            </ol>
          </nav>
        </div>
      </div>

      {listError ? (
        <div className="row">
          <div className="col-12">
            <div className="alert alert-danger" role="alert">
              <div className="alert-message">{listError}</div>
            </div>
          </div>
        </div>
      ) : null}

      {query.isPending ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <p className="mb-0">Memuat…</p>
              </div>
            </div>
          </div>
        </div>
      ) : query.isError ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <div className="alert alert-danger mb-0" role="alert">
                  <div className="alert-message">
                    {query.error instanceof Error ? query.error.message : 'Gagal memuat data.'}{' '}
                    <button
                      type="button"
                      className="btn btn-sm btn-link p-0 align-baseline"
                      onClick={() => void query.refetch()}
                      disabled={query.isFetching}
                    >
                      {query.isFetching ? 'Memuat…' : 'Coba lagi'}
                    </button>
                    <div className="small mt-1">
                      <a href="/tournament">Kembali ke daftar turnamen</a>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : query.data.data.tournament === null ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <p className="mb-0">
                  Belum ada turnamen aktif. Mengalihkan ke{' '}
                  <a href="/tournament">daftar turnamen</a>…
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <KategoriTables
          data={query.data.data}
          onCreate={openCreate}
          onEdit={openEdit}
          onDelete={(type, row) => void deleteKategori(type, row)}
          onDeleteSeni={(row) => void deleteKategori('SENI', row)}
        />
      )}

      {dialog ? (
        <KategoriDialog
          state={dialog}
          busy={busy}
          error={dialogError}
          onClose={() => setDialog(null)}
          onSubmit={(nama) => void saveKategori(nama)}
        />
      ) : null}
    </div>
  )
}

interface KategoriTablesProps {
  data: KategoriScreenData
  onCreate: (group: KategoriTypeGroup) => void
  onEdit: (group: KategoriTypeGroup, row: KategoriMasterRow) => void
  onDelete: (type: KategoriTypeGroup['type'], row: KategoriMasterRow) => void
  onDeleteSeni: (row: KategoriSeniRow) => void
}

/** The three legacy cards: Kontingen, Kelas, Kategori Seni. */
function KategoriTables({ data, onCreate, onEdit, onDelete, onDeleteSeni }: KategoriTablesProps) {
  return (
    <>
      <div className="row">
        {data.typeList.map((group) => (
          <MasterTable
            key={group.type}
            group={group}
            onCreate={onCreate}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <a href="/kategori-seni/create" className="btn btn-primary float-end">
                Tambah Kategori Seni
              </a>
              <h5 className="card-title">Daftar Kategori Seni</h5>
            </div>
            <div className="card-body">
              <DataTable
                columns={seniColumns(onDeleteSeni)}
                data={[...data.kategoriSeniList]}
                keyField="id"
                searchPlaceholder="Cari kategori seni…"
                searchText={(row) => `${row.nama} ${row.jenis}`}
                defaultSortFieldId="nama"
                noDataText="Belum ada kategori seni."
              />
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

interface MasterTableProps {
  group: KategoriTypeGroup
  onCreate: (group: KategoriTypeGroup) => void
  onEdit: (group: KategoriTypeGroup, row: KategoriMasterRow) => void
  onDelete: (type: KategoriTypeGroup['type'], row: KategoriMasterRow) => void
}

/** One `typeList` card (Kontingen / Kelas) with the legacy columns and actions. */
function MasterTable({ group, onCreate, onEdit, onDelete }: MasterTableProps) {
  const columns: TableColumn<KategoriMasterRow>[] = [
    {
      id: 'no',
      name: 'No',
      width: '5%',
      sortable: false,
      selector: (_row, index) => (index ?? 0) + 1,
      cell: (_row, index) => (index ?? 0) + 1,
    },
    {
      id: 'nama',
      name: 'Nama',
      width: '80%',
      sortable: true,
      selector: (row) => row.nama,
    },
    {
      id: 'aksi',
      name: '',
      width: '15%',
      button: true,
      sortable: false,
      cell: (row) => (
        <>
          <button
            type="button"
            className="btn btn-sm btn-info js-kategori-edit"
            data-id={row.id}
            data-url="/kategori/update"
            data-nama={row.nama}
            onClick={() => onEdit(group, row)}
            aria-label={`Edit ${row.nama}`}
          >
            <i className="fas fa-edit" />
          </button>{' '}
          <button
            type="button"
            className="btn btn-sm btn-danger js-kategori-delete"
            data-id={row.id}
            data-url="/kategori/delete"
            onClick={() => onDelete(group.type, row)}
            aria-label={`Hapus ${row.nama}`}
          >
            <i className="fas fa-trash" />
          </button>
        </>
      ),
    },
  ]

  return (
    <div className="col-12">
      <div className="card">
        <div className="card-header">
          <button
            type="button"
            className="btn btn-primary float-end js-kategori-create"
            data-type={group.type}
            data-url="/kategori/save"
            onClick={() => onCreate(group)}
          >
            Tambah {group.name}
          </button>
          <h5 className="card-title">Daftar {group.name}</h5>
        </div>
        <div className="card-body">
          <DataTable
            columns={columns}
            data={[...group.list]}
            keyField="id"
            searchPlaceholder={`Cari ${group.name.toLowerCase()}…`}
            searchText={(row) => row.nama}
            defaultSortFieldId="nama"
            noDataText={`Belum ada ${group.name.toLowerCase()}.`}
          />
        </div>
      </div>
    </div>
  )
}

/** Kategori seni columns: typed edit/delete actions (no state-changing GET). */
function seniColumns(onDelete: (row: KategoriSeniRow) => void): TableColumn<KategoriSeniRow>[] {
  return [
  {
    id: 'no',
    name: 'No',
    width: '5%',
    sortable: false,
    selector: (_row, index) => (index ?? 0) + 1,
    cell: (_row, index) => (index ?? 0) + 1,
  },
  {
    id: 'nama',
    name: 'Nama',
    width: '60%',
    sortable: true,
    selector: (row) => row.nama,
  },
  {
    id: 'jenis',
    name: 'Jenis',
    width: '20%',
    sortable: true,
    selector: (row) => row.jenis,
    cell: (row) => (row.jenis ? row.jenis : '-'),
  },
  {
    id: 'aksi',
    name: '',
    width: '15%',
    button: true,
    sortable: false,
    cell: (row) => (
      <>
        <Link
          to="/kategori-seni/edit/$id"
          params={{ id: String(row.id) }}
          className="btn btn-sm btn-info"
          aria-label={`Edit ${row.nama}`}
        >
          <i className="fas fa-edit" />
        </Link>{' '}
        <button
          type="button"
          className="btn btn-sm btn-danger"
          aria-label={`Hapus ${row.nama}`}
          onClick={() => onDelete(row)}
        >
          <i className="fas fa-trash" />
        </button>
      </>
    ),
  },
  ]
}

interface KategoriDialogProps {
  state: KategoriDialogState
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: (nama: string) => void
}

/**
 * Bootstrap modal markup (no Bootstrap JS): same purpose as the legacy
 * `vex.dialog.open` add/edit prompt, with the same Indonesian buttons
 * ("Simpan" / "Kembali") and the "Tambah/Edit <Jenis>" title.
 */
function KategoriDialog({ state, busy, error, onClose, onSubmit }: KategoriDialogProps) {
  const [nama, setNama] = useState(state.initialNama)
  const title = `${state.mode === 'edit' ? 'Edit' : 'Tambah'} ${state.name}`

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    onSubmit(nama)
  }

  return (
    <div
      className="modal fade show d-block"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
      onClick={onClose}
    >
      <div className="modal-dialog" role="document" onClick={(event) => event.stopPropagation()}>
        <form className="modal-content" onSubmit={handleSubmit}>
          <div className="modal-header">
            <h5 className="modal-title">{title}</h5>
            <button type="button" className="close" aria-label="Tutup" onClick={onClose}>
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
          <div className="modal-body">
            {error ? (
              <div className="alert alert-danger" role="alert">
                <div className="alert-message">{error}</div>
              </div>
            ) : null}
            <input type="hidden" name="type" value={state.type} />
            <label className="form-label" htmlFor="kategori-dialog-nama">
              Nama
            </label>
            <input
              type="text"
              className="form-control"
              id="kategori-dialog-nama"
              name="nama"
              value={nama}
              onChange={(event) => setNama(event.target.value)}
              autoFocus
              required
            />
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Kembali
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Simpan
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
