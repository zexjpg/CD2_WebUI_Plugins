// 入口只负责两件事：最早安装解码器钩子，然后把装配交给 app/wire.js。
//
// 注意：`decoder-hook` 必须第一个 import。它在模块求值时就把 window.CdMedia 换成
// 访问器，抢在 CD2 动态插入 cd-player.js 之前（@run-at document-start）。
// 详见 REFACTOR-PLAN.md「特别说明：document-start 钩子」。
//
// 说明：原脚本是一个立即执行 IIFE。这里把它包成 start() 再调用，
// 避免 Rollup 在未压缩 IIFE 产物里生成 `"use strict"(function...` 这种非法拼接。
import './player/new-ui/decoder-hook.js';
import { start } from './app/wire.js';

start();
