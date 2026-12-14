import "./App.css";
import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
import Home from "./pages/Home";
import Edit from "./pages/Edit";
import Create from "./pages/Create";
import CreateSlideshow from "./pages/CreateSlideshow";
import LiveSession from "./pages/LiveSession";
import Layout from "./components/Layout";

function App() {
  return (
    <BrowserRouter
      {...(process.env.NODE_ENV === "development"
        ? { basename: "/nasheeds-all-night" }
        : {})}
    >
      <Layout>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/:slug" element={<Edit />} />
          <Route path="/create" element={<Create />} />
          <Route path="/create/nasheed" element={<Create />} />
          <Route path="/create/slideshow" element={<CreateSlideshow />} />
          <Route path="/create/slideshow/:id" element={<CreateSlideshow />} />
          <Route path="/create/session" element={<Navigate to="/" replace />} />
          <Route path="/session/:sessionId" element={<LiveSession />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}

export default App;
