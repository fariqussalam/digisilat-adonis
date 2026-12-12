import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import Modal from 'react-bootstrap/Modal'

type Question = { message: string; answer: (confirmed: boolean) => void }
const Confirm = createContext<((message: string) => Promise<boolean>) | null>(null)

export function useConfirm() {
  const confirm = useContext(Confirm)
  if (!confirm) throw new Error('ConfirmProvider is missing')
  return confirm
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question | null>(null)
  const ask = useCallback((message: string) => new Promise<boolean>(answer => {
    setQuestion({ message, answer })
  }), [])

  function finish(confirmed: boolean) {
    setQuestion(null)
    question?.answer(confirmed)
  }

  return (
    <Confirm.Provider value={ask}>
      {children}
      <Modal show={!!question} aria-label="Konfirmasi" centered animation={false} onHide={() => finish(false)}>
        <Modal.Body style={{ whiteSpace: 'pre-line' }}>{question?.message}</Modal.Body>
        <Modal.Footer>
          <button className="btn btn-secondary" onClick={() => finish(false)}>Batal</button>
          <button className="btn btn-primary" onClick={() => finish(true)}>Ya</button>
        </Modal.Footer>
      </Modal>
    </Confirm.Provider>
  )
}
