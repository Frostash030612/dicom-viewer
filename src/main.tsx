import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';


//找到页面上的id=“root”，然后挂载App
ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />    
    </React.StrictMode>
);