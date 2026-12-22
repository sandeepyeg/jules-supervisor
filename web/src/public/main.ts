import { createApp } from 'vue';
import PublicApp from './PublicApp.vue';
import { publicRouter } from './router';
import '../styles.css';
import './public.css';

createApp(PublicApp).use(publicRouter).mount('#app');
