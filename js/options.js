// Saves options to chrome.storage
const saveOptions = () => {
  const dynamic_tasks = document.getElementById('dynamic_tasks').checked;
  const sort_by = document.getElementById('sort_by').value ?? 'id';
  const sort_direction = document.getElementById('sort_direction').value ?? 'asc';
  const min_timer_seconds = parseInt(document.getElementById('min_timer_seconds').value) || 0;

  chrome.storage.local.set(
    {
      dynamic_tasks: dynamic_tasks,
      sort_by: sort_by,
      sort_direction: sort_direction,
      min_timer_seconds: min_timer_seconds
    },
    () => {
      // Update status to let user know options were saved.
      const status = document.getElementById('status');
      status.textContent = 'Options saved.';
      setTimeout(() => {
        status.textContent = '';
      }, 2000);
    }
  );
};

// Restores select box and checkbox state using the preferences
// stored in chrome.storage.
const restoreOptions = () => {
  chrome.storage.local.get(
    {
      dynamic_tasks: false,
      sort_by: 'id',
      sort_direction: 'asc',
      min_timer_seconds: 0
    },
    (items) => {
      document.getElementById('dynamic_tasks').checked = items.dynamic_tasks;
      document.getElementById('sort_by').value = items.sort_by;
      document.getElementById('sort_direction').value = items.sort_direction;
      document.getElementById('min_timer_seconds').value = items.min_timer_seconds;
    }
  );
};

document.addEventListener('DOMContentLoaded', restoreOptions);
document.getElementById('save').addEventListener('click', saveOptions);
