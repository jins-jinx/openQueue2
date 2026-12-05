import { render } from 'preact';
import { App } from './app';
import './index.css';
import { installAudioUnlock } from './sound';

installAudioUnlock();

render(<App />, document.getElementById('app')!);
