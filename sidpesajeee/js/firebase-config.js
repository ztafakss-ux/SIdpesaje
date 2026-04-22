// js/firebase-config.js
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import {
    getFirestore, collection, addDoc, getDocs, updateDoc, doc,
    query, orderBy, onSnapshot, serverTimestamp, where,
    setDoc, getDoc, writeBatch, deleteDoc, limit, runTransaction, Timestamp
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyAOraPD6LrhNXEqM0ClPEwZwPEWfVG1ZMk',
  authDomain: 'sidpesaje.firebaseapp.com',
  projectId: 'sidpesaje',
  storageBucket: 'sidpesaje.firebasestorage.app',
  messagingSenderId: '449735968404',
  appId: '1:449735968404:web:8d103e1655e7cd76635681',
  measurementId: 'G-5KX8TYL5JX'
};

console.log("Firebase Config Loaded - API Key (length):", firebaseConfig.apiKey.length);

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();

// Instagram Token (Token Oficial)
const INSTAGRAM_ACCESS_TOKEN = 'IGAARE9wWeKbpBZAGJqbWFzVEktaWpmRFVzWnNBY2pLZAzhpektMbi16TnVKU1dvN1VxckpDcENKcVhRTFZA3Q1JySEtJeV9lZAzEybEpoVXd0SVlOVnp1UEoxMmFYSEh5R2ljQkRCWDFZAR1dGODJOVjVnU2VUaENLNkxXcUF6VkZAjQQZDZD';

export {
    auth,
    db,
    googleProvider,
    signInWithPopup,
    signOut,
    onAuthStateChanged,
    collection,
    addDoc,
    getDocs,
    updateDoc,
    doc,
    query,
    orderBy,
    onSnapshot,
    serverTimestamp,
    where,
    setDoc,
    getDoc,
    writeBatch,
    deleteDoc,
    limit,
    runTransaction,
    Timestamp,
    INSTAGRAM_ACCESS_TOKEN
};

