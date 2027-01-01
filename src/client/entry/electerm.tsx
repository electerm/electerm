import { createRoot } from 'react-dom/client'
import 'antd/dist/reset.css'
import '@fontsource/maple-mono/index.css'
import Main from '../components/main/index.tsx'

const container = document.getElementById('container')
if (!container) throw new Error('Missing renderer container')
const rootElement = createRoot(container)
rootElement.render(
  <Main />
)
