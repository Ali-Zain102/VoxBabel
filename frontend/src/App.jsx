import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Lobby from './components/Lobby/index.jsx';
import MeetingRoom from './components/MeetingRoom/index.jsx';
import HostControls from './components/HostControls/index.jsx';
import './styles/global.css';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Lobby />} />
        <Route path="/meeting/:roomId" element={<MeetingRoom />} />
        <Route path="/host/:roomId" element={<HostControls />} />
        <Route path="/dashboard" element={<h1>Dashboard</h1>} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
