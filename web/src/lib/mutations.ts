/** Open the current live score sheet as a PDF in a separate window. */
export function openScorePdf(currentUrl: string): void {
  const separator = currentUrl.includes('?') ? '&' : '?'
  const form = document.createElement('form')
  form.method = 'post'
  form.action = '/pertandingan/export-pdf'
  form.target = '_blank'
  form.style.display = 'none'
  const input = document.createElement('input')
  input.type = 'hidden'
  input.name = 'printed_url'
  input.value = `${currentUrl}${separator}for_printed=1`
  form.appendChild(input)
  document.body.appendChild(form)
  form.submit()
  form.remove()
}
