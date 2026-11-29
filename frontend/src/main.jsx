import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import { AuthProvider } from "./auth/AuthContext.jsx";
import { QuillProvider } from "./quill/QuillContext.jsx";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <QuillProvider>
          <App />
        </QuillProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
