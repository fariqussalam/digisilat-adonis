/** Port of `resources/views/index.edge` — the welcome card. */
export function Home() {
  return (
    <div className="container-fluid p-0">
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              <h2 className="text-center">Welcome to DigiSilat Scoring System</h2>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
