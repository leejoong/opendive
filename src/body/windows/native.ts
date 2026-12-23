/**
 * The Windows functions OpenDive calls, declared once. Loading this file on
 * another system fails, so only the Windows body imports it.
 *
 * Handles are plain numbers here ('intptr'), pointers to memory are BigInt.
 */

import koffi from 'koffi';

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const advapi32 = koffi.load('advapi32.dll');
const dwmapi = koffi.load('dwmapi.dll');

/** Passed by value to a few functions. */
export const POINT = koffi.struct('OD_POINT', { x: 'int32', y: 'int32' });

// input
export const SendInput = user32.func('SendInput', 'uint32', ['uint32', 'void *', 'int32']);
export const MapVirtualKeyW = user32.func('MapVirtualKeyW', 'uint32', ['uint32', 'uint32']);
export const GetAsyncKeyState = user32.func('GetAsyncKeyState', 'int16', ['int32']);
export const GetCursorPos = user32.func('GetCursorPos', 'int32', ['void *']);
export const GetSystemMetrics = user32.func('GetSystemMetrics', 'int32', ['int32']);
export const SetProcessDpiAwarenessContext = user32.func('SetProcessDpiAwarenessContext', 'int32', ['intptr']);

// windows
export const GetForegroundWindow = user32.func('GetForegroundWindow', 'intptr', []);
export const SetForegroundWindow = user32.func('SetForegroundWindow', 'int32', ['intptr']);
export const AllowSetForegroundWindow = user32.func('AllowSetForegroundWindow', 'int32', ['uint32']);
export const GetWindowTextW = user32.func('GetWindowTextW', 'int32', ['intptr', 'void *', 'int32']);
export const GetClassNameW = user32.func('GetClassNameW', 'int32', ['intptr', 'void *', 'int32']);
export const GetWindowThreadProcessId = user32.func('GetWindowThreadProcessId', 'uint32', ['intptr', 'void *']);
export const GetTopWindow = user32.func('GetTopWindow', 'intptr', ['intptr']);
export const GetWindow = user32.func('GetWindow', 'intptr', ['intptr', 'uint32']);
export const GetAncestor = user32.func('GetAncestor', 'intptr', ['intptr', 'uint32']);
export const FindWindowExW = user32.func('FindWindowExW', 'intptr', ['intptr', 'intptr', 'str16', 'str16']);
export const GetWindowLongW = user32.func('GetWindowLongW', 'int32', ['intptr', 'int32']);
export const IsWindowVisible = user32.func('IsWindowVisible', 'int32', ['intptr']);
export const IsIconic = user32.func('IsIconic', 'int32', ['intptr']);
export const WindowFromPoint = user32.func('WindowFromPoint', 'intptr', [POINT]);
export const DwmGetWindowAttribute = dwmapi.func('DwmGetWindowAttribute', 'int32', ['intptr', 'uint32', 'void *', 'uint32']);

// messages, for the guard
export const CreateWindowExW = user32.func('CreateWindowExW', 'intptr', [
  'uint32', 'str16', 'str16', 'uint32', 'int32', 'int32', 'int32', 'int32', 'intptr', 'intptr', 'intptr', 'void *',
]);
export const GetMessageW = user32.func('GetMessageW', 'int32', ['void *', 'intptr', 'uint32', 'uint32']);
export const DispatchMessageW = user32.func('DispatchMessageW', 'intptr', ['void *']);
export const PostMessageW = user32.func('PostMessageW', 'int32', ['intptr', 'uint32', 'uintptr', 'intptr']);
export const PostThreadMessageW = user32.func('PostThreadMessageW', 'int32', ['uint32', 'uint32', 'uintptr', 'intptr']);
export const SetTimer = user32.func('SetTimer', 'uintptr', ['intptr', 'uintptr', 'uint32', 'void *']);
export const RegisterRawInputDevices = user32.func('RegisterRawInputDevices', 'int32', ['void *', 'uint32', 'uint32']);
export const RegisterHotKey = user32.func('RegisterHotKey', 'int32', ['intptr', 'int32', 'uint32', 'uint32']);
export const UnregisterHotKey = user32.func('UnregisterHotKey', 'int32', ['intptr', 'int32']);
export const GetRawInputData = user32.func('GetRawInputData', 'uint32', ['intptr', 'uint32', 'void *', 'void *', 'uint32']);

// processes
export const GetCurrentThreadId = kernel32.func('GetCurrentThreadId', 'uint32', []);
export const GetCurrentThread = kernel32.func('GetCurrentThread', 'intptr', []);
export const GetCurrentProcess = kernel32.func('GetCurrentProcess', 'intptr', []);
export const SetThreadPriority = kernel32.func('SetThreadPriority', 'int32', ['intptr', 'int32']);
export const OpenProcess = kernel32.func('OpenProcess', 'intptr', ['uint32', 'int32', 'uint32']);
export const CloseHandle = kernel32.func('CloseHandle', 'int32', ['intptr']);
export const QueryFullProcessImageNameW = kernel32.func('QueryFullProcessImageNameW', 'int32', ['intptr', 'uint32', 'void *', 'void *']);
export const OpenProcessToken = advapi32.func('OpenProcessToken', 'int32', ['intptr', 'uint32', 'void *']);
export const GetTokenInformation = advapi32.func('GetTokenInformation', 'int32', ['intptr', 'uint32', 'void *', 'uint32', 'void *']);

/** Reads UTF-16 text that a function wrote into a buffer. */
export function text16(buffer: Buffer, units: number): string {
  return buffer.toString('utf16le', 0, units * 2);
}

/** Real pixels on every monitor, whatever its scaling. Has to run before any window exists. */
export function useRealPixels(): void {
  const PER_MONITOR_AWARE_V2 = -4;
  SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2);
}
