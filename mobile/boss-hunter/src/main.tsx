import { createRoot } from 'react-dom/client'
import BossHunterGame from '../../../src/components/boss-hunter/BossHunterGame'

// Standalone app: guest play, progress saved on the device. Online sign-in comes in phase 2.
createRoot(document.getElementById('root')!).render(<BossHunterGame online={false} inApp />)
