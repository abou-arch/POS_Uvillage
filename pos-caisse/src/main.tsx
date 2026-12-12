import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts.css'
import App from './App.tsx'
import { VirtualKeyboard } from './components/VirtualKeyboard'
import { installScanKeyboard } from './lib/scanKeyboard'

// Douchette sur un poste AZERTY : les codes s'écrivent juste dans tous les champs de code (voir lib/scanKeyboard.ts).
installScanKeyboard()

// Démo (npm run build:demo) : la fausse API tourne dans la page. Absent du build normal (code mort éliminé).
if (import.meta.env.MODE === 'demo') await (await import('./demo/install')).installDemoApi()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <VirtualKeyboard />
  </StrictMode>,
)
