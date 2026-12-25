'use strict';
// Other platform shells can provide the same message transport before startup.
const musicHost=window.MusicHost??{
 post(message){window.chrome.webview.postMessage(message)},
 receive(handler){window.chrome.webview.addEventListener('message',event=>handler(event.data))}
};
