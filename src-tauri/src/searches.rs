use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

struct Active {
    request_id: Option<String>,
    cancelled: Arc<AtomicBool>,
}

// Each window has one sidebar search. Never hold this lock across disk I/O.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, Active>>);

pub struct Registration<'a> {
    owner: &'a Searches,
    window: String,
    pub cancelled: Arc<AtomicBool>,
}

impl Searches {
    pub fn start(&self, window: &str, request_id: Option<String>) -> Registration<'_> {
        let cancelled = Arc::new(AtomicBool::new(false));
        let next = Active {
            request_id,
            cancelled: cancelled.clone(),
        };
        let mut active = self.0.lock().unwrap();
        if let Some(previous) = active.insert(window.to_owned(), next) {
            previous.cancelled.store(true, Ordering::Relaxed);
        }
        Registration {
            owner: self,
            window: window.to_owned(),
            cancelled,
        }
    }

    // Only window destruction cancels without a request ID.
    pub fn cancel(&self, window: &str, id: Option<&str>) -> bool {
        let mut active = self.0.lock().unwrap();
        let Some(job) = active.get(window) else {
            return false;
        };
        if id.is_some() && job.request_id.as_deref() != id {
            return false;
        }
        job.cancelled.store(true, Ordering::Relaxed);
        active.remove(window);
        true
    }
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        // A late worker must not unregister its replacement.
        let mut active = self.owner.0.lock().unwrap();
        if active
            .get(&self.window)
            .is_some_and(|job| Arc::ptr_eq(&job.cancelled, &self.cancelled))
        {
            active.remove(&self.window);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn superseded_and_stale_requests_do_not_affect_current_or_other_windows() {
        let jobs = Searches::default();
        let old = jobs.start("main", Some("a".into()));
        let other = jobs.start("pin", Some("a".into()));
        let fresh = jobs.start("main", Some("b".into()));
        assert!(old.cancelled.load(Ordering::Relaxed));
        drop(old);
        assert!(!jobs.cancel("main", Some("a")));
        assert!(!fresh.cancelled.load(Ordering::Relaxed));
        assert!(jobs.cancel("main", Some("b")));
        assert!(fresh.cancelled.load(Ordering::Relaxed));
        assert!(!other.cancelled.load(Ordering::Relaxed));
        drop((fresh, other));
        assert!(jobs.0.lock().unwrap().is_empty());
    }

    #[test]
    fn destruction_also_cancels_legacy_jobs() {
        let jobs = Searches::default();
        let job = jobs.start("main", None);
        assert!(!jobs.cancel("main", Some("a")));
        assert!(jobs.cancel("main", None));
        assert!(job.cancelled.load(Ordering::Relaxed));
        assert!(jobs.0.lock().unwrap().is_empty());
    }
}
