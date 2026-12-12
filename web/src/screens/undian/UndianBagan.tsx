import { Bracket } from 'react-brackets'
import { drawStage } from '@shared/bracket'

export function UndianBagan() {
  return (
    <div>
      <h3>Bagan Pertandingan</h3>
      {Array.from({ length: 49 }, (_, index) => index + 2).map(size => (
        <section key={size} className="card p-3">
          <h4>Bagan {size} Peserta</h4>
          <Bracket stage={drawStage(size)} mode="scroll" />
        </section>
      ))}
    </div>
  )
}
