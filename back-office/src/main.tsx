import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts.css'
import './styles.css'
import App from './App'
import { installScanKeyboard } from './lib/scanKeyboard'

// Douchette sur un poste AZERTY : les codes s'écrivent juste dans tous les champs de code (voir lib/scanKeyboard.ts).
installScanKeyboard()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
