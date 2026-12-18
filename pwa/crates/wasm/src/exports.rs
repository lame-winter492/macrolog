//! The functions a page calls. Memory handed in with `alloc` belongs to the call that takes it.
//! An answer is its length (4 bytes, little-endian) and the JSON, valid until the next call.

use crate::Engine;
use serde_json::Value;
use std::cell::RefCell;

#[link(wasm_import_module = "host")]
extern "C" {
    /// Fills memory with random bytes.
    #[link_name = "random"]
    fn host_random(ptr: *mut u8, len: usize);
}

fn random(buf: &mut [u8]) {
    // SAFETY: the host writes exactly `len` bytes, all inside `buf`.
    unsafe { host_random(buf.as_mut_ptr(), buf.len()) }
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new(random));
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn answer(v: &Value) -> *const u8 {
    ANSWER.with_borrow_mut(|a| {
        a.clear();
        a.extend([0; 4]);
        serde_json::to_writer(&mut *a, v).expect("a JSON value can always be written");
        let len = u32::try_from(a.len() - 4).expect("wasm32 has no longer answers");
        a[..4].copy_from_slice(&len.to_le_bytes());
        a.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// # Safety
/// `ptr` and `len` come from one `alloc` and haven't been taken yet.
unsafe fn take(ptr: *mut u8, len: usize) -> Vec<u8> {
    Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)).into_vec()
}

/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> *const u8 {
    let message = take(ptr, len);
    answer(&ENGINE.with_borrow_mut(|e| e.call(&message)))
}

/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn load_foods(ptr: *mut u8, len: usize) -> *const u8 {
    let text = take(ptr, len);
    answer(&ENGINE.with_borrow_mut(|e| e.load_foods(text)))
}
