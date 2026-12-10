/**
 * 文件说明：React 应用入口文件（src/main.tsx）
 * 职责：将顶层 <App /> 组件挂载到 index.html 的 #root 节点上。
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';


//找到页面上的id=“root”，然后挂载App
ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />    
    </React.StrictMode>
);