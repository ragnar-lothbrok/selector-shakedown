#!/usr/bin/env node
import { runCommand } from './command.js';

process.exitCode = runCommand(process.argv.slice(2), { out: (text) => console.log(text), err: (text) => console.error(text) });
