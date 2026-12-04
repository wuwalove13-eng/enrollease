"""
tests/test_enrollease.py
Unit tests verifying FIFO Queue, Hash Table, Binary Min-Heap,
Merge Sort, Binary Search, and Priority Scheduler edge cases.
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from dsa_core import (
    BinaryMinHeap,
    FIFOQueue,
    HashTable,
    PriorityScheduler,
    binary_search,
    merge_sort,
)


class TestEnrollEaseDSA(unittest.TestCase):
    def test_fifo_queue_order_and_empty(self):
        q = FIFOQueue()
        self.assertTrue(q.is_empty())
        self.assertIsNone(q.dequeue())

        q.enqueue("Q-0001")
        q.enqueue("Q-0002")
        q.enqueue("Q-0003")

        self.assertEqual(q.size(), 3)
        self.assertEqual(q.peek(), "Q-0001")
        self.assertEqual(q.dequeue(), "Q-0001")
        self.assertEqual(q.dequeue(), "Q-0002")
        self.assertEqual(q.dequeue(), "Q-0003")
        self.assertTrue(q.is_empty())

    def test_hash_table_insert_lookup_resize_delete(self):
        ht = HashTable(initial_capacity=8)
        for i in range(25):
            ht.insert(f"REF-{i:04d}", {"id": i})

        self.assertEqual(ht.size(), 25)
        self.assertGreater(ht.capacity, 8)
        self.assertEqual(ht.get("REF-0012")["id"], 12)
        self.assertIsNone(ht.get("REF-9999"))

        self.assertTrue(ht.delete("REF-0012"))
        self.assertFalse(ht.contains("REF-0012"))

    def test_binary_heap_priority_and_tie_breaking(self):
        heap = BinaryMinHeap()
        heap.insert(2, 1, "Graduating-First")
        heap.insert(1, 2, "PWD-First")
        heap.insert(2, 3, "Graduating-Second")
        heap.insert(1, 4, "PWD-Second")

        self.assertEqual(heap.extract_min(), "PWD-First")
        self.assertEqual(heap.extract_min(), "PWD-Second")
        self.assertEqual(heap.extract_min(), "Graduating-First")
        self.assertEqual(heap.extract_min(), "Graduating-Second")
        self.assertIsNone(heap.extract_min())

    def test_merge_sort_and_binary_search(self):
        records = [
            {"queue_number": "Q-0004", "name": "D"},
            {"queue_number": "Q-0001", "name": "A"},
            {"queue_number": "Q-0003", "name": "C"},
            {"queue_number": "Q-0002", "name": "B"},
        ]
        sorted_recs = merge_sort(records, key_func=lambda r: r["queue_number"])
        self.assertEqual(
            [r["queue_number"] for r in sorted_recs],
            ["Q-0001", "Q-0002", "Q-0003", "Q-0004"],
        )

        found = binary_search(sorted_recs, "Q-0003", key_func=lambda r: r["queue_number"])
        self.assertIsNotNone(found)
        self.assertEqual(found["name"], "C")

        missing = binary_search(sorted_recs, "Q-9999", key_func=lambda r: r["queue_number"])
        self.assertIsNone(missing)

    def test_scheduler_priority_and_cancelled_skip(self):
        heap = BinaryMinHeap()
        fifo = FIFOQueue()
        ht = HashTable()
        scheduler = PriorityScheduler(heap, fifo, ht)

        r1 = {"reference_number": "REF-1", "status": "Waiting"}
        r2 = {"reference_number": "REF-2", "status": "Cancelled"}
        r3 = {"reference_number": "REF-3", "status": "Waiting"}

        for r in (r1, r2, r3):
            ht.insert(r["reference_number"], r)

        fifo.enqueue(r1)
        heap.insert(1, 2, r2)
        heap.insert(2, 3, r3)

        first, src1 = scheduler.call_next()
        self.assertEqual(first["reference_number"], "REF-3")
        self.assertIn("Binary Min-Heap", src1)

        second, src2 = scheduler.call_next()
        self.assertEqual(second["reference_number"], "REF-1")
        self.assertIn("FIFO Queue", src2)


if __name__ == "__main__":
    unittest.main()