import { render } from 'preact';
import '../../styles/global.css';
import './style.css';
import { App } from './App';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Bulk import root element was not found.');
}

render(<App />, root);
