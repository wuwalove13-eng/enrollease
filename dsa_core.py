"""
dsa_core.py
Core Data Structures and Algorithms Layer for EnrollEase.
All structures and sorting/searching algorithms are implemented from scratch.
"""

from typing import Any, Callable, Dict, List, Optional, Tuple


class QueueNode:
    def __init__(self, data: Any) -> None:
        self.data = data
        self.next: Optional["QueueNode"] = None


class FIFOQueue:
    """First-In, First-Out Queue for regular service requests."""

    def __init__(self) -> None:
        self.front: Optional[QueueNode] = None
        self.rear: Optional[QueueNode] = None
        self._size: int = 0

    def is_empty(self) -> bool:
        return self._size == 0

    def size(self) -> int:
        return self._size

    def enqueue(self, item: Any) -> None:
        """Add an item to the rear of the queue in O(1) time."""
        new_node = QueueNode(item)
        if self.rear is None:
            self.front = new_node
            self.rear = new_node
        else:
            self.rear.next = new_node
            self.rear = new_node
        self._size += 1

    def dequeue(self) -> Optional[Any]:
        """Remove and return the front item in O(1) time."""
        if self.is_empty():
            return None
        assert self.front is not None
        removed_data = self.front.data
        self.front = self.front.next
        if self.front is None:
            self.rear = None
        self._size -= 1
        return removed_data

    def peek(self) -> Optional[Any]:
        """Return the front item without removing it in O(1) time."""
        if self.front is None:
            return None
        return self.front.data

    def to_list(self) -> List[Any]:
        """Traverse queue items for UI display without modifying the queue."""
        items: List[Any] = []
        current = self.front
        while current is not None:
            items.append(current.data)
            current = current.next
        return items


class HashTable:
    """Custom Hash Table using separate chaining for fast record retrieval."""

    def __init__(self, initial_capacity: int = 32) -> None:
        self.capacity: int = max(8, initial_capacity)
        self.buckets: List[List[Tuple[str, Any]]] = [[] for _ in range(self.capacity)]
        self._size: int = 0

    def _hash(self, key: str) -> int:
        hash_val = 0
        prime = 31
        for ch in str(key):
            hash_val = (hash_val * prime + ord(ch)) % self.capacity
        return hash_val

    def _resize(self) -> None:
        old_buckets = self.buckets
        self.capacity *= 2
        self.buckets = [[] for _ in range(self.capacity)]
        self._size = 0
        for bucket in old_buckets:
            for key, value in bucket:
                self.insert(key, value)

    def load_factor(self) -> float:
        return round(self._size / self.capacity, 3)

    def size(self) -> int:
        return self._size

    def insert(self, key: str, value: Any) -> None:
        """Insert or update a key-value pair in O(1) average time."""
        if (self._size + 1) / self.capacity > 0.75:
            self._resize()

        index = self._hash(key)
        bucket = self.buckets[index]
        for i, (existing_key, _) in enumerate(bucket):
            if existing_key == key:
                bucket[i] = (key, value)
                return
        bucket.append((key, value))
        self._size += 1

    def get(self, key: str) -> Optional[Any]:
        """Retrieve a value by key in O(1) average time."""
        index = self._hash(key)
        bucket = self.buckets[index]
        for existing_key, value in bucket:
            if existing_key == key:
                return value
        return None

    def contains(self, key: str) -> bool:
        return self.get(key) is not None

    def delete(self, key: str) -> bool:
        """Remove a key-value pair in O(1) average time."""
        index = self._hash(key)
        bucket = self.buckets[index]
        for i, (existing_key, _) in enumerate(bucket):
            if existing_key == key:
                bucket.pop(i)
                self._size -= 1
                return True
        return False

    def values(self) -> List[Any]:
        all_vals: List[Any] = []
        for bucket in self.buckets:
            for _, value in bucket:
                all_vals.append(value)
        return all_vals

    def bucket_snapshot(self, limit: int = 10) -> List[Dict[str, Any]]:
        """Return non-empty buckets for live Hash Table visualization."""
        snapshot: List[Dict[str, Any]] = []
        for idx, bucket in enumerate(self.buckets):
            if bucket:
                snapshot.append({"bucket_index": idx, "keys": [k for k, _ in bucket]})
                if len(snapshot) >= limit:
                    break
        return snapshot


class BinaryMinHeap:
    """Min-Heap Priority Queue ordered by (priority_level, arrival_seq)."""

    def __init__(self) -> None:
        self.heap: List[Tuple[int, int, Any]] = []

    def is_empty(self) -> bool:
        return len(self.heap) == 0

    def size(self) -> int:
        return len(self.heap)

    def _parent(self, idx: int) -> int:
        return (idx - 1) // 2

    def _left(self, idx: int) -> int:
        return 2 * idx + 1

    def _right(self, idx: int) -> int:
        return 2 * idx + 2

    def _has_higher_priority(self, i: int, j: int) -> bool:
        return (self.heap[i][0], self.heap[i][1]) < (self.heap[j][0], self.heap[j][1])

    def _heapify_up(self, idx: int) -> None:
        while idx > 0:
            parent_idx = self._parent(idx)
            if self._has_higher_priority(idx, parent_idx):
                self.heap[idx], self.heap[parent_idx] = self.heap[parent_idx], self.heap[idx]
                idx = parent_idx
            else:
                break

    def _heapify_down(self, idx: int) -> None:
        n = len(self.heap)
        while True:
            smallest = idx
            left = self._left(idx)
            right = self._right(idx)

            if left < n and self._has_higher_priority(left, smallest):
                smallest = left
            if right < n and self._has_higher_priority(right, smallest):
                smallest = right

            if smallest != idx:
                self.heap[idx], self.heap[smallest] = self.heap[smallest], self.heap[idx]
                idx = smallest
            else:
                break

    def insert(self, priority_level: int, arrival_seq: int, item: Any) -> None:
        self.heap.append((priority_level, arrival_seq, item))
        self._heapify_up(len(self.heap) - 1)

    def extract_min(self) -> Optional[Any]:
        if self.is_empty():
            return None
        root_item = self.heap[0][2]
        last_item = self.heap.pop()
        if not self.is_empty():
            self.heap[0] = last_item
            self._heapify_down(0)
        return root_item

    def peek(self) -> Optional[Any]:
        if self.is_empty():
            return None
        return self.heap[0][2]

    def to_ordered_list(self) -> List[Any]:
        sorted_entries = merge_sort(
            self.heap,
            key_func=lambda entry: (entry[0], entry[1]),
        )
        return [entry[2] for entry in sorted_entries]


def merge_sort(
    items: List[Any],
    key_func: Callable[[Any], Any] = lambda x: x,
    reverse: bool = False,
) -> List[Any]:
    if len(items) <= 1:
        return list(items)

    mid = len(items) // 2
    left_half = merge_sort(items[:mid], key_func=key_func, reverse=reverse)
    right_half = merge_sort(items[mid:], key_func=key_func, reverse=reverse)

    return _merge(left_half, right_half, key_func=key_func, reverse=reverse)


def _merge(
    left: List[Any],
    right: List[Any],
    key_func: Callable[[Any], Any],
    reverse: bool,
) -> List[Any]:
    merged: List[Any] = []
    i = 0
    j = 0

    while i < len(left) and j < len(right):
        left_key = key_func(left[i])
        right_key = key_func(right[j])

        take_left = (left_key >= right_key) if reverse else (left_key <= right_key)
        if take_left:
            merged.append(left[i])
            i += 1
        else:
            merged.append(right[j])
            j += 1

    while i < len(left):
        merged.append(left[i])
        i += 1

    while j < len(right):
        merged.append(right[j])
        j += 1

    return merged


def binary_search(
    sorted_items: List[Any],
    target: Any,
    key_func: Callable[[Any], Any] = lambda x: x,
) -> Optional[Any]:
    low = 0
    high = len(sorted_items) - 1

    while low <= high:
        mid = (low + high) // 2
        mid_key = key_func(sorted_items[mid])
        if mid_key == target:
            return sorted_items[mid]
        elif mid_key < target:
            low = mid + 1
        else:
            high = mid - 1
    return None


class PriorityScheduler:
    """Selects next Waiting request: BinaryMinHeap first, then FIFOQueue."""

    def __init__(
        self,
        priority_heap: BinaryMinHeap,
        fifo_queue: FIFOQueue,
        records_by_ref: HashTable,
    ) -> None:
        self.priority_heap = priority_heap
        self.fifo_queue = fifo_queue
        self.records_by_ref = records_by_ref

    def call_next(self) -> Tuple[Optional[Dict[str, Any]], str]:
        while not self.priority_heap.is_empty():
            candidate = self.priority_heap.extract_min()
            if candidate is None:
                break
            latest = self.records_by_ref.get(candidate["reference_number"])
            if latest and latest["status"] == "Waiting":
                return latest, "Binary Min-Heap (Priority Queue)"

        while not self.fifo_queue.is_empty():
            candidate = self.fifo_queue.dequeue()
            if candidate is None:
                break
            latest = self.records_by_ref.get(candidate["reference_number"])
            if latest and latest["status"] == "Waiting":
                return latest, "FIFO Queue (Regular Lane)"

        return None, "None"